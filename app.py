import json
import os
import traceback
import unicodedata
from pathlib import Path
from threading import Lock
from time import perf_counter
from urllib.parse import urlparse
from uuid import uuid4

from flask import Flask, jsonify, render_template, request, url_for
from ollama import chat, list as listar_modelos_ollama


app = Flask(__name__)

app.config["MAX_CONTENT_LENGTH"] = 25 * 1024 * 1024


# ---------------------------------------------------------
# CONFIGURACIÓN
# ---------------------------------------------------------
# Todos los valores pueden cambiarse con variables de entorno
# (ver .env.example) sin modificar el código.

def leer_entorno(nombre: str, por_defecto: str) -> str:
    return os.environ.get(nombre, por_defecto).strip() or por_defecto


def leer_entero(nombre: str, por_defecto: int) -> int:
    try:
        return int(leer_entorno(nombre, str(por_defecto)))
    except ValueError:
        return por_defecto


def leer_booleano(nombre: str, por_defecto: bool = False) -> bool:
    valor = os.environ.get(nombre, "").strip().lower()

    if not valor:
        return por_defecto

    return valor in {"1", "true", "si", "sí", "yes"}


CARPETA_BASE = Path(__file__).resolve().parent

# Relativa a app.py, no al directorio desde donde se ejecuta.
CARPETA_AUDIOS = CARPETA_BASE / "audios_temporales"
CARPETA_AUDIOS.mkdir(exist_ok=True)

MODELO_WHISPER = leer_entorno("MODELO_WHISPER", "small")
MODELO_RESPUESTAS = leer_entorno(
    "MODELO_RESPUESTAS", "asistente-docente-rapido"
)
# En pruebas con 18 intervenciones ambiguas, qwen2.5:3b acertó 18/18
# (~3 s) y el modelo de 1.5b, 15/18 (~1.5 s).
MODELO_CLASIFICADOR = leer_entorno("MODELO_CLASIFICADOR", "qwen2.5:3b")

# Whisper y Ollama comparten la CPU. Si cada uno usa todos los núcleos,
# al coincidir hay más hilos que núcleos y ambos se frenan.
HILOS_WHISPER = leer_entero("HILOS_WHISPER", 4)
HILOS_OLLAMA = leer_entero("HILOS_OLLAMA", 4)

HOST = leer_entorno("HOST", "127.0.0.1")
PUERTO = leer_entero("PUERTO", 5000)

# Desactivado por defecto: el depurador de Werkzeug permite ejecutar
# código si el servidor queda expuesto en la red.
MODO_DEBUG = leer_booleano("DEBUG", False)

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

# Frases que Whisper suele inventar sobre silencio o ruido, aprendidas
# de subtítulos de videos. Se comparan normalizadas (sin tildes).
FRASES_ALUCINADAS = (
    "amara.org",
    "subtitulos realizados por",
    "subtitulos por la comunidad",
    "subtitulado por",
    "gracias por ver el video",
    "suscribete al canal",
    "no olvides suscribirte",
    "dale like",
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

INSTRUCCIONES_RESPUESTA = (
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


# ---------------------------------------------------------
# MODELOS Y BLOQUEOS
# ---------------------------------------------------------

# Whisper se carga al primer uso (o al arrancar con `python app.py`),
# no al importar el módulo: así las pruebas no necesitan el modelo.
_modelo_whisper = None
_bloqueo_carga_whisper = Lock()

# Whisper se usa de una transcripción a la vez.
bloqueo_whisper = Lock()

# Clasificación y respuestas comparten la misma CPU. Con dos bloqueos
# separados se ejecutaban a la vez y ambas iban más lentas; con uno
# solo se turnan. Whisper conserva su propio bloqueo para que la
# transcripción no espere detrás de las respuestas.
bloqueo_ollama = Lock()


def obtener_modelo_whisper():
    global _modelo_whisper

    with _bloqueo_carga_whisper:
        if _modelo_whisper is None:
            from faster_whisper import WhisperModel

            print(f"Cargando modelo Whisper '{MODELO_WHISPER}'...")

            _modelo_whisper = WhisperModel(
                MODELO_WHISPER,
                device="cpu",
                compute_type="int8",
                cpu_threads=HILOS_WHISPER
            )

            print("Modelo Whisper cargado correctamente.")

    return _modelo_whisper


# ---------------------------------------------------------
# SEGURIDAD
# ---------------------------------------------------------

@app.before_request
def rechazar_otros_origenes():
    """
    Cualquier página abierta en el navegador podría enviar audio a
    127.0.0.1:5000 y ocupar la CPU. Las peticiones del propio
    asistente traen un Origin igual al host; las demás se rechazan.
    """
    if request.method != "POST":
        return None

    origen = request.headers.get("Origin")

    if origen and urlparse(origen).netloc != request.host:
        return jsonify({
            "error": "Origen no permitido."
        }), 403

    return None


def respuesta_error(mensaje: str, error: Exception, codigo: int = 500):
    """
    Registra el error completo en la consola del servidor. El detalle
    técnico solo se envía al navegador en modo debug.
    """
    print(f"{mensaje} {error}")
    traceback.print_exc()

    cuerpo = {"error": mensaje}

    if MODO_DEBUG:
        cuerpo["detalle"] = str(error)

    return jsonify(cuerpo), codigo


# ---------------------------------------------------------
# PÁGINA PRINCIPAL
# ---------------------------------------------------------

@app.context_processor
def inyectar_version_estatica():
    """
    Agrega ?v=<fecha de modificación> a los archivos estáticos para
    que el navegador no use una versión antigua tras un cambio.
    """
    def url_estatica(nombre: str) -> str:
        ruta = Path(app.static_folder) / nombre

        try:
            version = int(ruta.stat().st_mtime)
        except OSError:
            version = 0

        return url_for("static", filename=nombre, v=version)

    return {"url_estatica": url_estatica}


@app.route("/")
def inicio():
    return render_template("index.html")


@app.route("/api/estado", methods=["GET"])
def estado_servicios():
    """Indica si Ollama responde y si están instalados los modelos."""
    requeridos = sorted({MODELO_RESPUESTAS, MODELO_CLASIFICADOR})

    try:
        instalados = listar_modelos_ollama()
        nombres = {
            normalizar_nombre_modelo(modelo.model)
            for modelo in instalados.models
        }
    except Exception as error:
        print(f"Ollama no responde: {error}")

        return jsonify({
            "ollama": False,
            "modelos_faltantes": requeridos
        })

    faltantes = [
        modelo
        for modelo in requeridos
        if normalizar_nombre_modelo(modelo) not in nombres
    ]

    return jsonify({
        "ollama": True,
        "modelos_faltantes": faltantes
    })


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

        # Whisper no sigue instrucciones: el prompt solo condiciona
        # el estilo (español, puntuación, signos de interrogación).
        # best_of no se usa: solo tiene efecto con temperature > 0.
        parametros = {
            "language": "es",
            "task": "transcribe",
            "vad_filter": True,
            "vad_parameters": {
                "min_silence_duration_ms": 500,
                "speech_pad_ms": 300
            },
            "beam_size": 3,
            "temperature": 0,
            "condition_on_previous_text": False,
            "no_speech_threshold": 0.5,
            "log_prob_threshold": -1.0,
            "compression_ratio_threshold": 2.4,
            "hotwords": VOCABULARIO_WHISPER,
            "initial_prompt": PROMPT_BASE_WHISPER + contexto
        }

        modelo = obtener_modelo_whisper()

        with bloqueo_whisper:
            segmentos, _informacion = modelo.transcribe(
                str(ruta_temporal),
                **parametros
            )

            textos = [
                segmento.text.strip()
                for segmento in segmentos
                if segmento.text.strip()
                and not es_alucinacion(segmento.text)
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
            "duracion": duracion
        })

    except Exception as error:
        return respuesta_error(
            "No fue posible transcribir el fragmento.",
            error
        )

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
                    "num_ctx": 2048,
                    "num_thread": HILOS_OLLAMA
                },
                keep_alive="2h"
            )

        return jsonify(
            interpretar_clasificacion(
                obtener_texto_respuesta(respuesta)
            )
        )

    except Exception as error:
        return respuesta_error(
            "No fue posible analizar la intervención. "
            "Comprueba que Ollama esté funcionando y que "
            f"el modelo {MODELO_CLASIFICADOR} esté instalado.",
            error
        )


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

    contexto = recortar_contexto(contexto, MAX_CONTEXTO_RESPUESTA)

    if not tema:
        tema = "Programación y tecnología"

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
                        "content": INSTRUCCIONES_RESPUESTA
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
                    "repeat_penalty": 1.1,
                    "num_thread": HILOS_OLLAMA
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
        return respuesta_error(
            "No fue posible generar la respuesta. "
            "Comprueba que Ollama esté funcionando y que "
            f"el modelo {MODELO_RESPUESTAS} esté instalado.",
            error
        )


# ---------------------------------------------------------
# FUNCIONES AUXILIARES
# ---------------------------------------------------------

def obtener_texto_respuesta(respuesta) -> str:
    try:
        return respuesta.message.content.strip()
    except AttributeError:
        return respuesta["message"]["content"].strip()


def interpretar_clasificacion(texto_json: str) -> dict:
    """
    Valida la salida del clasificador. Lanza ValueError si no es un
    objeto JSON. Acepta es_pregunta como booleano o como texto
    ("true"/"false"): bool("false") sería True.
    """
    resultado = json.loads(texto_json)

    if not isinstance(resultado, dict):
        raise ValueError("El clasificador no devolvió un objeto JSON.")

    valor = resultado.get("es_pregunta", False)

    if isinstance(valor, str):
        es_pregunta = valor.strip().lower() in {"true", "si", "sí"}
    else:
        es_pregunta = valor is True

    pregunta = str(resultado.get("pregunta") or "").strip()

    confianza = max(
        0,
        min(100, convertir_entero(resultado.get("confianza", 0)))
    )

    if not es_pregunta:
        pregunta = ""

    return {
        "es_pregunta": es_pregunta and bool(pregunta),
        "pregunta": pregunta,
        "confianza": confianza
    }


def normalizar_texto(texto: str) -> str:
    sin_tildes = unicodedata.normalize("NFD", texto.lower())

    return "".join(
        caracter
        for caracter in sin_tildes
        if unicodedata.category(caracter) != "Mn"
    )


def es_alucinacion(texto: str) -> bool:
    normalizado = normalizar_texto(texto)

    return any(
        frase in normalizado
        for frase in FRASES_ALUCINADAS
    )


def normalizar_nombre_modelo(nombre: str) -> str:
    """'modelo' y 'modelo:latest' son el mismo modelo en Ollama."""
    nombre = nombre.strip()

    if ":" not in nombre:
        nombre += ":latest"

    return nombre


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
    # Se carga antes de aceptar peticiones para que el primer
    # fragmento no espere la carga del modelo.
    obtener_modelo_whisper()

    if MODO_DEBUG and HOST not in {"127.0.0.1", "localhost"}:
        print(
            "ADVERTENCIA: modo debug con HOST distinto de 127.0.0.1. "
            "El depurador permite ejecutar código desde la red."
        )

    app.run(
        host=HOST,
        port=PUERTO,
        debug=MODO_DEBUG,
        use_reloader=False,
        threaded=True
    )
