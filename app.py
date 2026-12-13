import json
from pathlib import Path
from threading import Lock
from time import perf_counter
from uuid import uuid4

from flask import Flask, jsonify, render_template, request
from faster_whisper import WhisperModel
from ollama import chat


app = Flask(__name__)

app.config["MAX_CONTENT_LENGTH"] = 25 * 1024 * 1024


# ---------------------------------------------------------
# CONFIGURACIÓN
# ---------------------------------------------------------

CARPETA_AUDIOS = Path("audios_temporales")
CARPETA_AUDIOS.mkdir(exist_ok=True)

MODELO_WHISPER = "small"
MODELO_RESPUESTAS = "asistente-docente-rapido"
# En pruebas con 18 intervenciones ambiguas, qwen2.5:3b acertó 18/18
# (~3 s) y el modelo de 1.5b, 15/18 (~1.5 s).
MODELO_CLASIFICADOR = "qwen2.5:3b"

# Whisper solo conserva los últimos ~223 tokens del initial_prompt.
# 300 caracteres de contexto (~90 tokens) más la frase base quedan
# bajo ese límite.
MAX_CONTEXTO_TRANSCRIPCION = 300
MAX_CONTEXTO_RESPUESTA = 800
MAX_INTERVENCION_CLASIFICADOR = 700

# El vocabulario se entrega como hotwords: faster-whisper lo antepone
# al prompt por separado, de modo que el contexto no lo desplaza.
VOCABULARIO_WHISPER = (
    "Python, JavaScript, HTML, CSS, SQL, Django, Flask, Angular, "
    "Node.js, Visual Studio Code, GitHub, for, while, if, else, "
    "range, input, print, variable, contador, acumulador, lista, "
    "función, ciclo, framework, API, base de datos"
)

PROMPT_BASE_WHISPER = (
    "Clase de programación en español de Chile. "
    "¿Cómo funciona un ciclo for? ¿Cuándo conviene usar while? "
)

# Ollama reemplaza el SYSTEM del Modelfile cuando la petición trae
# su propio mensaje system, así que estas reglas deben ir aquí.
REGLAS_IDIOMA = (
    "Responde exclusivamente en español. "
    "Nunca respondas en portugués ni mezcles español y portugués. "
    "Conserva en inglés los términos técnicos de programación, "
    "como for, while, input, print, range, string y framework. "
)


# ---------------------------------------------------------
# PROMPT DEL CLASIFICADOR
# ---------------------------------------------------------

INSTRUCCIONES_CLASIFICADOR = (
    REGLAS_IDIOMA +
    "Eres un clasificador de intervenciones transcritas de una clase "
    "de programación. Decide si un ESTUDIANTE le hace una pregunta o "
    "le expresa una duda al profesor, de forma directa o indirecta "
    "(por ejemplo: 'no entiendo...', 'tengo una duda con...', "
    "'quería saber si...').\n"
    "NO es pregunta cuando habla el profesor al grupo: se dirige a "
    "'ustedes' o 'les', da instrucciones, anuncia lo que va a explicar "
    "o cuenta su propia experiencia. Tampoco lo es una afirmación.\n"
    "Si es pregunta, reescríbela como una pregunta breve entre ¿ y ?, "
    "usando solo la información de la intervención. Nunca inventes una "
    "pregunta sobre otro tema.\n"
    "Si no es pregunta, el campo pregunta debe ser una cadena vacía.\n"
    "Responde solo con JSON: "
    '{"es_pregunta": true|false, "pregunta": "texto", '
    '"confianza": entero de 0 a 100}'
)


def _ejemplo(intervencion, es_pregunta, pregunta, confianza):
    return [
        {
            "role": "user",
            "content": (
                "Tema de la clase: Programación en Python\n"
                f"Intervención: {intervencion}"
            )
        },
        {
            "role": "assistant",
            "content": json.dumps(
                {
                    "es_pregunta": es_pregunta,
                    "pregunta": pregunta,
                    "confianza": confianza
                },
                ensure_ascii=False
            )
        }
    ]


# Ejemplos breves (few-shot): ayudan bastante a los modelos pequeños.
EJEMPLOS_CLASIFICADOR = [
    *_ejemplo(
        "No cacho bien cómo se usa el método append en las listas.",
        True, "¿Cómo se usa el método append en las listas?", 90
    ),
    *_ejemplo(
        "Si no les queda claro el ejemplo, levanten la mano.",
        False, "", 95
    ),
    *_ejemplo(
        "Quería preguntar si el código de la tarea se sube a GitHub.",
        True, "¿El código de la tarea se sube a GitHub?", 90
    ),
    *_ejemplo(
        "A mí al principio tampoco me quedaba claro cómo funcionaba "
        "la recursión.",
        False, "", 90
    ),
]


# ---------------------------------------------------------
# CARGA DE WHISPER
# ---------------------------------------------------------

print("Cargando modelo Whisper...")

modelo_whisper = WhisperModel(
    MODELO_WHISPER,
    device="cpu",
    compute_type="int8",
    cpu_threads=4
)

print("Modelo Whisper cargado correctamente.")


# Whisper se usa de una transcripción a la vez.
bloqueo_whisper = Lock()

# Clasificación y respuestas comparten la misma CPU. Con dos bloqueos
# separados se ejecutaban a la vez y ambas iban más lentas; con uno
# solo se turnan. Whisper conserva su propio bloqueo para que la
# transcripción no espere detrás de las respuestas.
bloqueo_ollama = Lock()


# ---------------------------------------------------------
# PÁGINA PRINCIPAL
# ---------------------------------------------------------

@app.route("/")
def inicio():
    return render_template("index.html")


# ---------------------------------------------------------
# TRANSCRIPCIÓN
# ---------------------------------------------------------

@app.route("/api/transcribir", methods=["POST"])
def transcribir():
    archivo_audio = request.files.get("audio")

    if archivo_audio is None:
        return jsonify({
            "error": "No se recibió ningún archivo de audio."
        }), 400

    if archivo_audio.filename == "":
        return jsonify({
            "error": "El archivo recibido no tiene nombre."
        }), 400

    contexto = recortar_contexto(
        request.form.get("contexto", ""),
        MAX_CONTEXTO_TRANSCRIPCION
    )

    extension = obtener_extension(
        archivo_audio.filename
    )

    ruta_temporal = CARPETA_AUDIOS / (
        f"{uuid4().hex}{extension}"
    )

    tiempo_inicio = perf_counter()

    try:
        archivo_audio.save(ruta_temporal)

        if ruta_temporal.stat().st_size == 0:
            return jsonify({
                "error": "El fragmento de audio está vacío."
            }), 400

        parametros = {
            "language": "es",
            "task": "transcribe",
            "vad_filter": True,
            "vad_parameters": {
                "min_silence_duration_ms": 500,
                "speech_pad_ms": 300
            },
            "beam_size": 3,
            "best_of": 3,
            "temperature": 0,
            "condition_on_previous_text": False,
            "no_speech_threshold": 0.5,
            "log_prob_threshold": -1.0,
            "compression_ratio_threshold": 2.4,
            "hotwords": VOCABULARIO_WHISPER
        }

        # Whisper no sigue instrucciones: el prompt solo condiciona
        # el estilo (español, puntuación, signos de interrogación).
        prompt = PROMPT_BASE_WHISPER

        if contexto:
            prompt += contexto

        parametros["initial_prompt"] = prompt

        with bloqueo_whisper:
            segmentos, informacion = modelo_whisper.transcribe(
                str(ruta_temporal),
                **parametros
            )

            textos = [
                segmento.text.strip()
                for segmento in segmentos
                if segmento.text.strip()
            ]

        texto_completo = " ".join(textos).strip()

        duracion = round(
            perf_counter() - tiempo_inicio,
            2
        )

        print(
            f"Transcripción completada en {duracion} segundos."
        )

        return jsonify({
            "texto": texto_completo,
            "idioma": informacion.language,
            "probabilidad_idioma": round(
                informacion.language_probability,
                4
            ),
            "duracion": duracion
        })

    except Exception as error:
        print(f"Error durante la transcripción: {error}")

        return jsonify({
            "error": "No fue posible transcribir el fragmento.",
            "detalle": str(error)
        }), 500

    finally:
        if ruta_temporal.exists():
            ruta_temporal.unlink()


# ---------------------------------------------------------
# CLASIFICACIÓN DE PREGUNTAS
# ---------------------------------------------------------

@app.route("/api/detectar-pregunta", methods=["POST"])
def detectar_pregunta():
    datos = request.get_json(silent=True) or {}

    texto = str(
        datos.get("texto", "")
    ).strip()

    tema = str(
        datos.get("tema", "")
    ).strip()

    if not texto:
        return jsonify({
            "es_pregunta": False,
            "pregunta": "",
            "confianza": 0
        })

    if not tema:
        tema = "Programación y tecnología"

    texto = texto[-MAX_INTERVENCION_CLASIFICADOR:]

    contenido = (
        f"Tema de la clase: {tema}\n"
        f"Intervención: {texto}"
    )

    try:
        with bloqueo_ollama:
            respuesta = chat(
                model=MODELO_CLASIFICADOR,
                messages=[
                    {
                        "role": "system",
                        "content": INSTRUCCIONES_CLASIFICADOR
                    },
                    *EJEMPLOS_CLASIFICADOR,
                    {
                        "role": "user",
                        "content": contenido
                    }
                ],
                format="json",
                options={
                    "temperature": 0,
                    # Con menos tokens el JSON queda truncado cuando
                    # la pregunta reformulada es larga.
                    "num_predict": 160,
                    "num_ctx": 2048
                },
                keep_alive="2h"
            )

        texto_json = obtener_texto_respuesta(
            respuesta
        )

        resultado = json.loads(texto_json)

        confianza = convertir_entero(
            resultado.get("confianza", 0)
        )

        confianza = max(0, min(100, confianza))

        return jsonify({
            "es_pregunta": bool(
                resultado.get("es_pregunta", False)
            ),
            "pregunta": str(
                resultado.get("pregunta", "")
            ).strip(),
            "confianza": confianza
        })

    except Exception as error:
        print(f"Error detectando pregunta: {error}")

        return jsonify({
            "error": "No fue posible analizar la intervención.",
            "detalle": str(error)
        }), 500


# ---------------------------------------------------------
# GENERACIÓN DE RESPUESTAS
# ---------------------------------------------------------

@app.route("/api/responder", methods=["POST"])
def responder_pregunta():
    datos = request.get_json(silent=True) or {}

    pregunta = str(
        datos.get("pregunta", "")
    ).strip()

    contexto = str(
        datos.get("contexto", "")
    ).strip()

    tema = str(
        datos.get("tema", "")
    ).strip()

    if not pregunta:
        return jsonify({
            "error": "No se recibió una pregunta."
        }), 400

    contexto = contexto[-MAX_CONTEXTO_RESPUESTA:]

    if not tema:
        tema = "Programación y tecnología"

    instrucciones = (
        "Eres un asistente para un profesor. " +
        REGLAS_IDIOMA +
        "Entrega una respuesta directa, clara y concreta. "
        "Utiliza un máximo de 45 palabras. "
        "Adapta la explicación a estudiantes principiantes. "
        "No saludes. "
        "No repitas la pregunta. "
        "No expliques tu razonamiento interno. "
        "No inventes información."
    )

    contenido_usuario = (
        f"Tema: {tema}\n"
        f"Contexto reciente: {contexto}\n"
        f"Pregunta: {pregunta}\n"
        "Entrega solamente la respuesta breve."
    )

    tiempo_inicio = perf_counter()

    try:
        with bloqueo_ollama:
            respuesta = chat(
                model=MODELO_RESPUESTAS,
                messages=[
                    {
                        "role": "system",
                        "content": instrucciones
                    },
                    {
                        "role": "user",
                        "content": contenido_usuario
                    }
                ],
                options={
                    "temperature": 0,
                    "num_predict": 70,
                    "num_ctx": 1024,
                    "repeat_penalty": 1.1
                },
                keep_alive="2h"
            )

        texto_respuesta = obtener_texto_respuesta(
            respuesta
        )

        if not texto_respuesta:
            return jsonify({
                "error": "El modelo no generó una respuesta."
            }), 500

        duracion = round(
            perf_counter() - tiempo_inicio,
            2
        )

        print(
            f"Respuesta generada en {duracion} segundos."
        )

        return jsonify({
            "respuesta": texto_respuesta,
            "modelo": MODELO_RESPUESTAS,
            "duracion": duracion
        })

    except Exception as error:
        print(f"Error al consultar Ollama: {error}")

        return jsonify({
            "error": (
                "No fue posible generar la respuesta. "
                "Comprueba que Ollama esté funcionando y que "
                f"el modelo {MODELO_RESPUESTAS} esté instalado."
            ),
            "detalle": str(error)
        }), 500


# ---------------------------------------------------------
# FUNCIONES AUXILIARES
# ---------------------------------------------------------

def obtener_texto_respuesta(respuesta) -> str:
    try:
        return respuesta.message.content.strip()
    except AttributeError:
        return respuesta["message"]["content"].strip()


def recortar_contexto(texto: str, maximo: int) -> str:
    """Devuelve los últimos `maximo` caracteres sin cortar palabras."""
    texto = " ".join(texto.split())

    if len(texto) <= maximo:
        return texto

    recorte = texto[-maximo:]
    espacio = recorte.find(" ")

    if espacio != -1:
        recorte = recorte[espacio + 1:]

    return recorte


def convertir_entero(valor) -> int:
    try:
        return int(valor)
    except (TypeError, ValueError):
        return 0


def obtener_extension(nombre_archivo: str) -> str:
    extension = Path(
        nombre_archivo
    ).suffix.lower()

    extensiones_permitidas = {
        ".webm",
        ".wav",
        ".mp3",
        ".m4a",
        ".ogg"
    }

    if extension in extensiones_permitidas:
        return extension

    return ".webm"


# ---------------------------------------------------------
# ERRORES
# ---------------------------------------------------------

@app.errorhandler(413)
def archivo_demasiado_grande(_error):
    return jsonify({
        "error": "El fragmento supera el tamaño permitido."
    }), 413


# ---------------------------------------------------------
# EJECUCIÓN
# ---------------------------------------------------------

if __name__ == "__main__":
    app.run(
        host="127.0.0.1",
        port=5000,
        debug=True,
        use_reloader=False,
        threaded=True
    )