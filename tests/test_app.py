"""
Pruebas del backend. No necesitan Ollama ni el modelo Whisper:
ambos se reemplazan por dobles de prueba.

Ejecutar desde la raíz del proyecto:
    python -m unittest discover -s tests -v
"""

import io
import json
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import app as aplicacion  # noqa: E402


def respuesta_ollama(contenido: str):
    return SimpleNamespace(message=SimpleNamespace(content=contenido))


class FuncionesAuxiliares(unittest.TestCase):
    def test_recortar_contexto_no_corta_palabras(self):
        texto = "uno dos tres cuatro cinco seis"
        self.assertEqual(
            aplicacion.recortar_contexto(texto, 12),
            "cinco seis"
        )

    def test_recortar_contexto_corto_se_conserva(self):
        self.assertEqual(
            aplicacion.recortar_contexto("  hola   mundo ", 50),
            "hola mundo"
        )

    def test_obtener_extension(self):
        self.assertEqual(aplicacion.obtener_extension("a.WAV"), ".wav")
        self.assertEqual(aplicacion.obtener_extension("a.exe"), ".webm")
        self.assertEqual(aplicacion.obtener_extension("sin"), ".webm")

    def test_es_alucinacion(self):
        self.assertTrue(aplicacion.es_alucinacion(
            "Subtítulos realizados por la comunidad de Amara.org"
        ))
        self.assertTrue(aplicacion.es_alucinacion(
            "¡Gracias por ver el vídeo!"
        ))
        self.assertFalse(aplicacion.es_alucinacion(
            "¿Cuál es la diferencia entre for y while?"
        ))

    def test_normalizar_nombre_modelo(self):
        self.assertEqual(
            aplicacion.normalizar_nombre_modelo("modelo"),
            "modelo:latest"
        )
        self.assertEqual(
            aplicacion.normalizar_nombre_modelo("qwen2.5:3b"),
            "qwen2.5:3b"
        )


class InterpretarClasificacion(unittest.TestCase):
    def test_pregunta_valida(self):
        resultado = aplicacion.interpretar_clasificacion(json.dumps({
            "es_pregunta": True,
            "pregunta": "¿Qué es una tupla?",
            "confianza": 90
        }))
        self.assertEqual(resultado, {
            "es_pregunta": True,
            "pregunta": "¿Qué es una tupla?",
            "confianza": 90
        })

    def test_false_como_texto_no_es_pregunta(self):
        # bool("false") es True: debe interpretarse como falso.
        resultado = aplicacion.interpretar_clasificacion(
            '{"es_pregunta": "false", "pregunta": "x", "confianza": 80}'
        )
        self.assertFalse(resultado["es_pregunta"])
        self.assertEqual(resultado["pregunta"], "")

    def test_true_como_texto(self):
        resultado = aplicacion.interpretar_clasificacion(
            '{"es_pregunta": "true", "pregunta": "¿x?", "confianza": 80}'
        )
        self.assertTrue(resultado["es_pregunta"])

    def test_confianza_fuera_de_rango_y_no_numerica(self):
        alta = aplicacion.interpretar_clasificacion(
            '{"es_pregunta": true, "pregunta": "¿x?", "confianza": 400}'
        )
        texto = aplicacion.interpretar_clasificacion(
            '{"es_pregunta": true, "pregunta": "¿x?", "confianza": "alta"}'
        )
        self.assertEqual(alta["confianza"], 100)
        self.assertEqual(texto["confianza"], 0)

    def test_pregunta_vacia_no_cuenta(self):
        resultado = aplicacion.interpretar_clasificacion(
            '{"es_pregunta": true, "pregunta": "", "confianza": 90}'
        )
        self.assertFalse(resultado["es_pregunta"])

    def test_json_que_no_es_objeto(self):
        with self.assertRaises(ValueError):
            aplicacion.interpretar_clasificacion("[1, 2]")

    def test_json_truncado(self):
        with self.assertRaises(ValueError):
            aplicacion.interpretar_clasificacion('{"es_pregunta": true, "preg')


class Rutas(unittest.TestCase):
    def setUp(self):
        self.cliente = aplicacion.app.test_client()

    def test_rechaza_otro_origen(self):
        respuesta = self.cliente.post(
            "/api/responder",
            json={"pregunta": "¿x?"},
            headers={"Origin": "https://otro-sitio.example"}
        )
        self.assertEqual(respuesta.status_code, 403)

    def test_acepta_mismo_origen(self):
        with mock.patch.object(
            aplicacion, "chat",
            return_value=respuesta_ollama("Una tupla no cambia.")
        ):
            respuesta = self.cliente.post(
                "/api/responder",
                json={"pregunta": "¿Qué es una tupla?"},
                headers={"Origin": "http://localhost"}
            )
        self.assertEqual(respuesta.status_code, 200)
        self.assertEqual(
            respuesta.get_json()["respuesta"],
            "Una tupla no cambia."
        )

    def test_responder_usa_limite_de_hilos(self):
        with mock.patch.object(
            aplicacion, "chat",
            return_value=respuesta_ollama("ok")
        ) as chat:
            self.cliente.post("/api/responder", json={"pregunta": "¿x?"})
        opciones = chat.call_args.kwargs["options"]
        self.assertEqual(opciones["num_thread"], aplicacion.HILOS_OLLAMA)

    def test_detectar_pregunta_usa_modelo_clasificador(self):
        salida = '{"es_pregunta": true, "pregunta": "¿x?", "confianza": 90}'
        with mock.patch.object(
            aplicacion, "chat",
            return_value=respuesta_ollama(salida)
        ) as chat:
            respuesta = self.cliente.post(
                "/api/detectar-pregunta",
                json={"texto": "No entiendo x."}
            )
        self.assertEqual(respuesta.status_code, 200)
        self.assertTrue(respuesta.get_json()["es_pregunta"])
        self.assertEqual(
            chat.call_args.kwargs["model"],
            aplicacion.MODELO_CLASIFICADOR
        )

    def test_error_de_ollama_sin_detalle_fuera_de_debug(self):
        with mock.patch.object(
            aplicacion, "chat",
            side_effect=ConnectionError("C:\\ruta\\interna")
        ), mock.patch.object(aplicacion, "MODO_DEBUG", False), \
                mock.patch("traceback.print_exc"):
            respuesta = self.cliente.post(
                "/api/responder",
                json={"pregunta": "¿x?"}
            )
        self.assertEqual(respuesta.status_code, 500)
        self.assertNotIn("detalle", respuesta.get_json())

    def test_estado_con_modelos_faltantes(self):
        instalados = SimpleNamespace(models=[
            SimpleNamespace(model=aplicacion.MODELO_CLASIFICADOR)
        ])
        with mock.patch.object(
            aplicacion, "listar_modelos_ollama",
            return_value=instalados
        ):
            datos = self.cliente.get("/api/estado").get_json()
        self.assertTrue(datos["ollama"])
        self.assertEqual(
            datos["modelos_faltantes"],
            [aplicacion.MODELO_RESPUESTAS]
        )

    def test_estado_sin_ollama(self):
        with mock.patch.object(
            aplicacion, "listar_modelos_ollama",
            side_effect=ConnectionError()
        ):
            datos = self.cliente.get("/api/estado").get_json()
        self.assertFalse(datos["ollama"])

    def test_transcribir_filtra_alucinaciones_y_borra_temporal(self):
        segmentos = [
            SimpleNamespace(text=" ¿Qué es un ciclo for? "),
            SimpleNamespace(text=" Subtítulos por la comunidad de Amara.org "),
        ]
        modelo = mock.Mock()
        modelo.transcribe.return_value = (iter(segmentos), None)

        with mock.patch.object(
            aplicacion, "obtener_modelo_whisper",
            return_value=modelo
        ):
            respuesta = self.cliente.post(
                "/api/transcribir",
                data={
                    "audio": (io.BytesIO(b"x" * 2000), "f.webm"),
                    "contexto": "palabra " * 200
                },
                content_type="multipart/form-data"
            )

        self.assertEqual(respuesta.status_code, 200)
        self.assertEqual(
            respuesta.get_json()["texto"],
            "¿Qué es un ciclo for?"
        )

        parametros = modelo.transcribe.call_args.kwargs
        self.assertNotIn("best_of", parametros)
        self.assertEqual(
            parametros["hotwords"],
            aplicacion.VOCABULARIO_WHISPER
        )
        contexto = parametros["initial_prompt"][
            len(aplicacion.PROMPT_BASE_WHISPER):
        ]
        self.assertLessEqual(
            len(contexto),
            aplicacion.MAX_CONTEXTO_TRANSCRIPCION
        )

        self.assertEqual(
            list(aplicacion.CARPETA_AUDIOS.glob("*.webm")),
            []
        )


if __name__ == "__main__":
    unittest.main()
