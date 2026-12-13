const btnIniciar = document.getElementById("btnIniciar");
const btnDetener = document.getElementById("btnDetener");
const btnLimpiar = document.getElementById("btnLimpiar");

const btnCopiar = document.getElementById("btnCopiar");
const btnDescargar = document.getElementById("btnDescargar");

const btnCopiarPreguntas = document.getElementById(
    "btnCopiarPreguntas"
);

const btnDescargarPreguntas = document.getElementById(
    "btnDescargarPreguntas"
);

const estado = document.getElementById("estado");
const mensaje = document.getElementById("mensaje");
const actividad = document.getElementById("actividad");

const textoTranscripcion = document.getElementById(
    "textoTranscripcion"
);

const listaPreguntas = document.getElementById(
    "listaPreguntas"
);

const contadorFragmentos = document.getElementById(
    "contadorFragmentos"
);

const fragmentosPendientes = document.getElementById(
    "fragmentosPendientes"
);

const contadorPreguntas = document.getElementById(
    "contadorPreguntas"
);

const resumenProcesados = document.getElementById(
    "resumenProcesados"
);

const resumenPendientes = document.getElementById(
    "resumenPendientes"
);

const resumenPreguntas = document.getElementById(
    "resumenPreguntas"
);

const informacionCaptura = document.getElementById(
    "informacionCaptura"
);

const duracionFragmento = document.getElementById(
    "duracionFragmento"
);

const fuenteAudio = document.getElementById(
    "fuenteAudio"
);

const temaClase = document.getElementById(
    "temaClase"
);


const SUPERPOSICION_MS = 2000;
const LONGITUD_MAXIMA_BUFFER = 900;

/*
 * Si una intervención sin puntuación final queda en espera,
 * se analiza igual pasado este tiempo sin texto nuevo.
 */
const TIEMPO_MAXIMO_BUFFER_MS = 20000;

/*
 * Con esta cantidad de fragmentos en espera se avisa que
 * la transcripción no alcanza a seguir el tiempo real.
 */
const LIMITE_FRAGMENTOS_ATRASADOS = 3;

/*
 * Frases habituales del profesor que tienen forma de pregunta,
 * pero no son dudas de estudiantes. Se comparan normalizadas
 * (sin tildes ni signos) contra la oración completa.
 */
const FRASES_DEL_PROFESOR = [
    "se entiende",
    "se entendio",
    "queda claro",
    "quedo claro",
    "les queda claro",
    "les quedo claro",
    "esta claro",
    "todo claro",
    "me explico",
    "me siguen",
    "alguna duda",
    "alguna pregunta",
    "hay dudas",
    "hay preguntas",
    "hay alguna duda",
    "hay alguna pregunta",
    "tienen dudas",
    "tienen preguntas",
    "tienen alguna duda",
    "tienen alguna pregunta",
    "alguien tiene dudas",
    "alguien tiene preguntas",
    "alguien tiene alguna duda",
    "alguien tiene alguna pregunta",
    "todo bien",
    "vamos bien",
    "estamos",
    "estamos bien",
    "me escuchan",
    "me escuchan bien",
    "se escucha",
    "se escucha bien",
    "ven mi pantalla",
    "se ve mi pantalla",
    "se ve bien",
    "cierto",
    "seguimos",
    "listo"
];

const PATRON_FRASE_PROFESOR = new RegExp(
    "^(?:(?:y|ya|ok|bueno|entonces|chiquillos|chicos|" +
    "profesor|profesora) )*" +
    `(?:${FRASES_DEL_PROFESOR.join("|")})` +
    "(?: (?:hasta aqui|hasta ahora|hasta ahi|ahi|o no|cierto))*$"
);

/*
 * Palabras con las que el profesor suele dirigirse al grupo.
 */
const PATRON_DIRIGIDO_AL_GRUPO =
    /\b(?:ustedes|alguien|chiquillos|chicos)\b/;


let streamCaptura = null;
let capturaActiva = false;
let intervaloGrabacion = null;

let grabadoresActivos = new Set();

let colaFragmentos = [];
let procesandoCola = false;

let colaDeteccion = [];
let procesandoDeteccion = false;

let colaRespuestas = [];
let procesandoRespuestas = false;

let totalProcesados = 0;
let totalPendientes = 0;
let numeroFragmento = 0;

let primeraTranscripcion = true;
let primeraPregunta = true;

let transcripcionCompleta = "";
let preguntasDetectadas = [];

let bufferDeteccion = "";
let horaBuffer = "";
let temporizadorBuffer = null;

/*
 * Se incrementa con «Limpiar todo». Los análisis que estaban
 * en curso comparan su sesión y descartan su resultado.
 */
let sesion = 0;


btnIniciar.addEventListener("click", iniciarCaptura);
btnDetener.addEventListener("click", detenerCaptura);
btnLimpiar.addEventListener("click", limpiarTodo);

btnCopiar.addEventListener("click", copiarTranscripcion);
btnDescargar.addEventListener("click", descargarTranscripcion);

btnCopiarPreguntas.addEventListener(
    "click",
    copiarPreguntas
);

btnDescargarPreguntas.addEventListener(
    "click",
    descargarPreguntas
);


async function iniciarCaptura() {
    try {
        limpiarMensajeError();

        if (fuenteAudio.value === "microfono") {
            streamCaptura =
                await navigator.mediaDevices.getUserMedia({
                    audio: {
                        echoCancellation: true,
                        noiseSuppression: true,
                        autoGainControl: true,
                        channelCount: 1
                    },
                    video: false
                });
        } else {
            streamCaptura =
                await navigator.mediaDevices.getDisplayMedia({
                    video: true,
                    audio: true
                });
        }

        const pistasAudio =
            streamCaptura.getAudioTracks();

        if (pistasAudio.length === 0) {
            detenerPistas();

            throw new Error(
                "La fuente seleccionada no contiene audio."
            );
        }

        capturaActiva = true;

        btnIniciar.disabled = true;
        btnDetener.disabled = false;

        fuenteAudio.disabled = true;
        duracionFragmento.disabled = true;

        cambiarEstado(
            "Escuchando",
            "estado-escuchando"
        );

        const pistaAudio = pistasAudio[0];

        informacionCaptura.textContent =
            `Audio capturado: ${
                pistaAudio.label || "fuente seleccionada"
            }`;

        mostrarMensaje(
            "Captura iniciada correctamente.",
            "mensaje-correcto"
        );

        streamCaptura.getTracks().forEach((pista) => {
            pista.addEventListener("ended", () => {
                if (capturaActiva) {
                    detenerCaptura();
                }
            });
        });

        iniciarGrabacionContinua();

    } catch (error) {
        console.error(error);

        mostrarMensaje(
            error.message ||
            "No fue posible iniciar la captura.",
            "mensaje-error"
        );

        cambiarEstado("Error", "estado-error");
    }
}


function iniciarGrabacionContinua() {
    const intervaloMs = Number(
        duracionFragmento.value
    );

    crearGrabadorTemporal(
        intervaloMs + SUPERPOSICION_MS
    );

    intervaloGrabacion = window.setInterval(() => {
        if (capturaActiva) {
            crearGrabadorTemporal(
                intervaloMs + SUPERPOSICION_MS
            );
        }
    }, intervaloMs);

    actividad.textContent =
        "Grabando audio continuamente...";
}


function crearGrabadorTemporal(duracionMs) {
    if (!capturaActiva || !streamCaptura) {
        return;
    }

    const pistaAudio =
        streamCaptura.getAudioTracks()[0];

    if (
        !pistaAudio ||
        pistaAudio.readyState !== "live"
    ) {
        detenerCaptura();
        return;
    }

    const streamSoloAudio = new MediaStream([
        pistaAudio
    ]);

    const tipoMime = obtenerTipoMime();

    const opciones = {
        audioBitsPerSecond: 192000
    };

    if (tipoMime) {
        opciones.mimeType = tipoMime;
    }

    let grabador;

    try {
        grabador = new MediaRecorder(
            streamSoloAudio,
            opciones
        );
    } catch (error) {
        console.error(error);

        mostrarMensaje(
            "El navegador no pudo grabar el audio.",
            "mensaje-error"
        );

        return;
    }

    const partesAudio = [];

    grabadoresActivos.add(grabador);

    grabador.addEventListener(
        "dataavailable",
        (evento) => {
            if (
                evento.data &&
                evento.data.size > 0
            ) {
                partesAudio.push(evento.data);
            }
        }
    );

    grabador.addEventListener("stop", () => {
        grabadoresActivos.delete(grabador);

        if (partesAudio.length === 0) {
            return;
        }

        const tipo =
            grabador.mimeType ||
            tipoMime ||
            "audio/webm";

        const audioBlob = new Blob(
            partesAudio,
            { type: tipo }
        );

        if (audioBlob.size < 1000) {
            return;
        }

        agregarFragmentoACola(audioBlob);
    });

    grabador.start();

    window.setTimeout(() => {
        if (grabador.state === "recording") {
            grabador.stop();
        }
    }, duracionMs);
}


function agregarFragmentoACola(audioBlob) {
    numeroFragmento++;

    colaFragmentos.push({
        numero: numeroFragmento,
        audioBlob
    });

    totalPendientes++;
    actualizarContadores();

    if (colaFragmentos.length >= LIMITE_FRAGMENTOS_ATRASADOS) {
        mostrarMensaje(
            "La transcripción va atrasada: " +
            `${colaFragmentos.length} fragmentos en espera. ` +
            "Prueba fragmentos más largos o un modelo " +
            "Whisper más pequeño.",
            "mensaje-error"
        );
    }

    procesarColaFragmentos();
}


async function procesarColaFragmentos() {
    if (procesandoCola) {
        return;
    }

    procesandoCola = true;

    while (colaFragmentos.length > 0) {
        const fragmento = colaFragmentos.shift();

        cambiarEstado(
            "Procesando",
            "estado-procesando"
        );

        actividad.textContent =
            `Transcribiendo fragmento ${fragmento.numero}...`;

        try {
            await enviarAudio(
                fragmento.audioBlob,
                fragmento.numero
            );

            totalProcesados++;

        } catch (error) {
            console.error(error);

            mostrarMensaje(
                `Error en el fragmento ${fragmento.numero}: ` +
                error.message,
                "mensaje-error"
            );

        } finally {
            totalPendientes--;
            actualizarContadores();
        }
    }

    procesandoCola = false;

    /*
     * Al detener la captura, el texto retenido ya no tendrá
     * continuación: se analiza en cuanto termina la cola.
     */
    if (!capturaActiva) {
        vaciarBufferDeteccion();
    }

    if (capturaActiva) {
        cambiarEstado(
            "Escuchando",
            "estado-escuchando"
        );

        actividad.textContent =
            "Captura activa.";
    } else {
        cambiarEstado(
            "Detenido",
            "estado-detenido"
        );

        actividad.textContent =
            "Todos los fragmentos fueron procesados.";
    }
}


async function enviarAudio(audioBlob, numero) {
    const extension = audioBlob.type.includes("ogg")
        ? "ogg"
        : "webm";

    const formulario = new FormData();

    formulario.append(
        "audio",
        audioBlob,
        `fragmento-${numero}.${extension}`
    );

    formulario.append(
        "contexto",
        transcripcionCompleta.slice(-1000)
    );

    const respuesta = await fetch(
        "/api/transcribir",
        {
            method: "POST",
            body: formulario
        }
    );

    const datos = await respuesta.json();

    if (!respuesta.ok) {
        throw new Error(
            datos.detalle ||
            datos.error ||
            "No fue posible transcribir el audio."
        );
    }

    if (datos.texto) {
        agregarTranscripcion(datos.texto);
    } else {
        /*
         * Un fragmento sin voz indica que la intervención
         * anterior terminó: se analiza lo que estaba retenido.
         */
        vaciarBufferDeteccion();
    }
}


function agregarTranscripcion(nuevoTexto) {
    const textoSinRepeticion =
        eliminarSuperposicion(
            transcripcionCompleta,
            nuevoTexto
        );

    if (!textoSinRepeticion) {
        return;
    }

    if (primeraTranscripcion) {
        textoTranscripcion.innerHTML = "";
        primeraTranscripcion = false;
    }

    const horaActual = obtenerHoraActual();

    const parrafo = document.createElement("p");
    parrafo.className = "fragmento";

    const hora = document.createElement("span");
    hora.className = "hora";
    hora.textContent = horaActual;

    const contenido = document.createElement("span");
    contenido.textContent = textoSinRepeticion;

    parrafo.appendChild(hora);
    parrafo.appendChild(contenido);

    textoTranscripcion.appendChild(parrafo);

    transcripcionCompleta = unirTexto(
        transcripcionCompleta,
        textoSinRepeticion
    );

    agregarIntervencionACola(
        textoSinRepeticion,
        horaActual
    );

    parrafo.scrollIntoView({
        behavior: "smooth",
        block: "end"
    });
}


function agregarIntervencionACola(texto, hora) {
    const textoLimpio = normalizarEspacios(texto);

    if (!textoLimpio) {
        return;
    }

    /*
     * Unimos siempre el texto pendiente del bloque anterior.
     */
    const textoCombinado = normalizarEspacios(
        `${bufferDeteccion} ${textoLimpio}`
    );

    /*
     * Consideramos que una intervención terminó si:
     * - termina en punto, interrogación o exclamación;
     * - o tiene suficiente longitud y no parece cortada.
     */
    const intervencionCompleta =
        terminaComoOracion(textoCombinado);

    if (!intervencionCompleta) {
        /*
         * Todavía no se analiza.
         * Se conserva hasta recibir el bloque siguiente, un
         * fragmento en silencio o hasta que pase el tiempo máximo.
         */
        if (!bufferDeteccion) {
            horaBuffer = hora;
        }

        bufferDeteccion =
            textoCombinado.slice(-LONGITUD_MAXIMA_BUFFER);

        programarVaciadoBuffer();

        actividad.textContent =
            "Esperando continuación de la intervención...";

        return;
    }

    /*
     * Ya tenemos una intervención suficientemente completa.
     */
    const horaIntervencion = horaBuffer || hora;

    cancelarVaciadoBuffer();
    bufferDeteccion = "";
    horaBuffer = "";

    encolarDeteccion(textoCombinado, horaIntervencion);
}


function encolarDeteccion(texto, hora) {
    const ultimo =
        colaDeteccion[
            colaDeteccion.length - 1
        ];

    if (
        ultimo &&
        normalizarTextoComparacion(ultimo.texto) ===
        normalizarTextoComparacion(texto)
    ) {
        return;
    }

    /*
     * La cola no se recorta: descartar elementos
     * significaba perder preguntas sin aviso.
     */
    colaDeteccion.push({
        texto,
        hora,
        sesion
    });

    procesarColaDeteccion();
}


function vaciarBufferDeteccion() {
    cancelarVaciadoBuffer();

    const texto = bufferDeteccion.trim();
    const hora = horaBuffer || obtenerHoraActual();

    bufferDeteccion = "";
    horaBuffer = "";

    if (texto) {
        encolarDeteccion(texto, hora);
    }
}


function programarVaciadoBuffer() {
    cancelarVaciadoBuffer();

    temporizadorBuffer = window.setTimeout(
        vaciarBufferDeteccion,
        TIEMPO_MAXIMO_BUFFER_MS
    );
}


function cancelarVaciadoBuffer() {
    if (temporizadorBuffer !== null) {
        clearTimeout(temporizadorBuffer);
        temporizadorBuffer = null;
    }
}

function terminaComoOracion(texto) {
    const textoLimpio = texto.trim();

    if (!textoLimpio) {
        return false;
    }

    /*
     * Si termina con puntuación fuerte,
     * asumimos que la intervención concluyó.
     */
    if (/[.!?]$/.test(textoLimpio)) {
        return true;
    }

    /*
     * Detecta finales que suelen indicar que el audio
     * quedó cortado entre bloques.
     */
    if (pareceTextoCortado(textoLimpio)) {
        return false;
    }

    /*
     * Si no hay puntuación, esperamos un poco más,
     * salvo que el texto ya sea suficientemente largo.
     */
    const cantidadPalabras =
        textoLimpio.split(/\s+/).length;

    return cantidadPalabras >= 35;
}


function pareceTextoCortado(texto) {
    const normalizado =
        normalizarTextoComparacion(texto);

    const palabras = normalizado.split(/\s+/);

    if (palabras.length === 0) {
        return false;
    }

    const ultimaPalabra =
        palabras[palabras.length - 1];

    /*
     * Conectores o estructuras que normalmente
     * necesitan una continuación.
     */
    const finalesIncompletos = [
        "y",
        "o",
        "pero",
        "porque",
        "aunque",
        "que",
        "como",
        "cuando",
        "donde",
        "si",
        "para",
        "por",
        "de",
        "del",
        "en",
        "con",
        "sin",
        "entre",
        "usar",
        "ser",
        "hacer",
        "evitar",
        "producir"
    ];

    if (finalesIncompletos.includes(ultimaPalabra)) {
        return true;
    }

    /*
     * Detecta una última palabra claramente truncada
     * por el bloque, por ejemplo "simúlte-".
     */
    if (/[-–—]$/.test(texto.trim())) {
        return true;
    }

    /*
     * Una pregunta que termina con una preposición
     * o verbo incompleto probablemente continúa.
     */
    const terminacionesIncompletas = [
        /\bconviene usar$/i,
        /\bseria mejor usar$/i,
        /\bcomo se puede$/i,
        /\bde que manera$/i,
        /\ben que casos$/i,
        /\bcual es la diferencia entre$/i,
        /\bque pasa si$/i
    ];

    return terminacionesIncompletas.some(
        (patron) => patron.test(texto.trim())
    );
}

async function procesarColaDeteccion() {
    if (procesandoDeteccion) {
        return;
    }

    procesandoDeteccion = true;

    try {
        while (colaDeteccion.length > 0) {
            const elemento = colaDeteccion.shift();

            await analizarIntervencion(
                elemento.texto,
                elemento.hora,
                elemento.sesion
            );
        }
    } catch (error) {
        console.error(
            "Error procesando la cola de detección:",
            error
        );

        mostrarMensaje(
            `Error al detectar preguntas: ${error.message}`,
            "mensaje-error"
        );
    } finally {
        procesandoDeteccion = false;
    }
}

async function analizarIntervencion(texto, hora, sesionOrigen) {
    if (sesionOrigen !== sesion) {
        return;
    }

    const resultadoReglas =
        evaluarPreguntaConReglas(texto);

    /*
     * Pregunta evidente:
     * se registra inmediatamente sin esperar a Ollama.
     */
    if (
        resultadoReglas.esPregunta &&
        resultadoReglas.puntaje >= 5
    ) {
        registrarPregunta(
            resultadoReglas.texto,
            hora,
            resultadoReglas.puntaje >= 8
                ? "Alta"
                : "Media"
        );

        return;
    }

    /*
     * Las frases que parecen claramente afirmativas
     * no se envían a Ollama.
     */
    if (!pareceIntervencionAmbigua(texto)) {
        return;
    }

    try {
        const respuesta = await fetch(
            "/api/detectar-pregunta",
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    texto: texto.slice(-700),
                    tema:
                        temaClase.value.trim() ||
                        "Programación y tecnología"
                })
            }
        );

        const datos = await respuesta.json();

        if (!respuesta.ok) {
            throw new Error(
                datos.detalle ||
                datos.error ||
                "No fue posible clasificar la intervención."
            );
        }

        /*
         * Si se usó «Limpiar todo» mientras Ollama respondía,
         * el resultado pertenece a la sesión anterior.
         */
        if (sesionOrigen !== sesion) {
            return;
        }

        if (
            datos.es_pregunta &&
            datos.pregunta &&
            datos.confianza >= 65
        ) {
            registrarPregunta(
                formatearPregunta(datos.pregunta),
                hora,
                convertirConfianza(datos.confianza)
            );
        }

    } catch (error) {
        console.error(
            "Error clasificando pregunta:",
            error
        );
    }
}

function pareceIntervencionAmbigua(texto) {
    const normalizado =
        normalizarTextoComparacion(texto);

    const expresionesAmbiguas = [
        "no entiendo",
        "no entendi",
        "no me queda claro",
        "tengo una duda",
        "tengo una pregunta",
        "queria saber",
        "queria preguntar",
        "me puede explicar",
        "puede explicar",
        "podria explicar",
        "me gustaria saber",
        "no se cuando",
        "no se como",
        "no se por que"
    ];

    return expresionesAmbiguas.some(
        (expresion) =>
            normalizado.includes(expresion)
    );
}


function evaluarPreguntaConReglas(textoOriginal) {
    const candidatos =
        separarEnOraciones(textoOriginal);

    let mejorResultado = {
        esPregunta: false,
        texto: "",
        puntaje: 0
    };

    for (const candidato of candidatos) {
        const texto =
            limpiarTextoPregunta(candidato);

        if (texto.length < 5) {
            continue;
        }

        const normalizado =
            normalizarTextoComparacion(texto);

        /*
         * «¿Se entiende?», «¿Alguna duda?»... las dice el
         * profesor; no son preguntas que haya que responder.
         */
        if (PATRON_FRASE_PROFESOR.test(normalizado)) {
            continue;
        }

        let puntaje = 0;

        /*
         * Si Whisper agregó signos de interrogación,
         * consideramos que hay una señal fuerte.
         */
        if (
            texto.includes("?") ||
            texto.includes("¿")
        ) {
            puntaje += 6;
        }

        /*
         * Inicios frecuentes de una pregunta.
         */
        const iniciosInterrogativos = [
            "que ",
            "como ",
            "cuando ",
            "donde ",
            "cual ",
            "cuales ",
            "quien ",
            "quienes ",
            "cuanto ",
            "cuantos ",
            "por que ",
            "para que ",
            "puedo ",
            "podemos ",
            "debo ",
            "debemos ",
            "se puede ",
            "es posible "
        ];

        if (
            iniciosInterrogativos.some(
                (inicio) =>
                    normalizado.startsWith(inicio)
            )
        ) {
            puntaje += 4;
        }

        /*
         * Expresiones frecuentes de alumnos.
         */
        const expresiones = [
            "tengo una duda",
            "tengo una pregunta",
            "queria preguntar",
            "queria saber",
            "me puede explicar",
            "puede explicar",
            "podria explicar",
            "puede repetir",
            "podria repetir",
            "como puedo",
            "como hago",
            "como se hace",
            "como funciona",
            "que significa",
            "cual es la diferencia",
            "que diferencia hay",
            "por que no",
            "para que sirve",
            "que pasa si",
            "se puede utilizar",
            "se puede usar",
            "cual seria",
            "en que caso"
        ];

        if (
            expresiones.some(
                (expresion) =>
                    normalizado.includes(expresion)
            )
        ) {
            puntaje += 4;
        }

        /*
         * Referencia directa al profesor.
         */
        if (
            normalizado.includes("profesor") ||
            normalizado.includes("profesora")
        ) {
            puntaje += 1;
        }

        /*
         * Una oración dirigida al grupo («¿Alguien terminó?»,
         * «¿Ustedes ya instalaron Python?») suele ser del
         * profesor. Baja del umbral de registro inmediato,
         * aunque Ollama todavía puede revisarla si es ambigua.
         */
        if (PATRON_DIRIGIDO_AL_GRUPO.test(normalizado)) {
            puntaje -= 3;
        }

        if (puntaje > mejorResultado.puntaje) {
            mejorResultado = {
                esPregunta: puntaje >= 4,
                texto: formatearPregunta(texto),
                puntaje
            };
        }
    }

    return mejorResultado;
}


function registrarPregunta(
    texto,
    hora,
    confianza
) {
    if (!texto) {
        return;
    }

    const claveNueva =
        normalizarTextoComparacion(texto);

    const yaExiste =
        preguntasDetectadas.some(
            (pregunta) => {
                return preguntasSonSimilares(
                    normalizarTextoComparacion(
                        pregunta.texto
                    ),
                    claveNueva
                );
            }
        );

    if (yaExiste) {
        return;
    }

    const pregunta = {
        id: generarIdPregunta(),
        numero: preguntasDetectadas.length + 1,
        texto,
        hora,
        confianza,
        respuesta: "",
        estadoRespuesta: "pendiente",
        eliminada: false
    };

    preguntasDetectadas.push(pregunta);

    const elementos = mostrarPregunta(pregunta);

    actualizarContadores();

    encolarRespuesta(pregunta, elementos);
}


/*
 * Todas las generaciones (automáticas, «Generar nuevamente»
 * y tras editar) pasan por la cola, una a la vez y sin
 * duplicados de la misma pregunta.
 */
function encolarRespuesta(pregunta, elementos) {
    if (pregunta.eliminada) {
        return;
    }

    const yaEnCola = colaRespuestas.some(
        (elemento) =>
            elemento.pregunta.id === pregunta.id
    );

    /*
     * Tampoco se repite si ya se está generando para el mismo
     * texto (sí cuando el texto cambió por una edición).
     */
    const yaGenerando =
        pregunta.estadoRespuesta === "procesando" &&
        pregunta.textoEnProceso === pregunta.texto;

    if (yaEnCola || yaGenerando) {
        return;
    }

    elementos.botonRegenerar.hidden = true;
    elementos.textoRespuesta.className =
        "respuesta-texto respuesta-cargando";
    elementos.textoRespuesta.textContent =
        "Esperando generación de respuesta...";

    colaRespuestas.push({
        pregunta,
        elementos
    });

    procesarColaRespuestas();
}


async function procesarColaRespuestas() {
    if (procesandoRespuestas) {
        return;
    }

    procesandoRespuestas = true;

    while (colaRespuestas.length > 0) {
        const elemento = colaRespuestas.shift();

        if (elemento.pregunta.eliminada) {
            continue;
        }

        await generarRespuesta(
            elemento.pregunta,
            elemento.elementos
        );
    }

    procesandoRespuestas = false;
}


function mostrarPregunta(pregunta) {
    if (primeraPregunta) {
        listaPreguntas.innerHTML = "";
        primeraPregunta = false;
    }

    const tarjeta = document.createElement("article");

    tarjeta.className = "pregunta";
    tarjeta.dataset.preguntaId = pregunta.id;

    const cabecera = document.createElement("div");
    cabecera.className = "pregunta-cabecera";

    const informacion = document.createElement("div");
    informacion.className = "pregunta-informacion";

    const numero = document.createElement("span");
    numero.className = "pregunta-numero";
    numero.textContent =
        `Pregunta ${pregunta.numero}`;

    const hora = document.createElement("span");
    hora.className = "pregunta-hora";
    hora.textContent = pregunta.hora;

    informacion.appendChild(numero);
    informacion.appendChild(hora);

    /*
     * Contenedor para los botones Editar y Eliminar.
     */
    const accionesPregunta =
        document.createElement("div");

    accionesPregunta.className =
        "pregunta-acciones";

    /*
     * Botón Editar.
     */
    const botonEditar =
        document.createElement("button");

    botonEditar.type = "button";
    botonEditar.className =
        "boton-editar-pregunta";
    botonEditar.textContent = "Editar";

    /*
     * Botón Eliminar.
     */
    const botonEliminar =
        document.createElement("button");

    botonEliminar.type = "button";
    botonEliminar.className =
        "boton-eliminar-pregunta";
    botonEliminar.textContent = "Eliminar";

    botonEliminar.addEventListener(
        "click",
        () => {
            solicitarEliminacionPregunta(
                pregunta.id
            );
        }
    );

    accionesPregunta.appendChild(botonEditar);
    accionesPregunta.appendChild(botonEliminar);

    cabecera.appendChild(informacion);
    cabecera.appendChild(accionesPregunta);

    const texto = document.createElement("p");
    texto.className = "pregunta-texto";
    texto.textContent = pregunta.texto;

    /*
     * Activa el editor dentro de la tarjeta.
     */
    botonEditar.addEventListener(
        "click",
        () => {
            activarEdicionPregunta(
                pregunta,
                {
                    tarjeta,
                    texto,
                    accionesPregunta,
                    textoRespuesta,
                    botonRegenerar
                }
            );
        }
    );

    const confianza = document.createElement("span");
    confianza.className = "pregunta-confianza";
    confianza.textContent =
        `Confianza: ${pregunta.confianza}`;

    const contenedorRespuesta =
        document.createElement("div");

    contenedorRespuesta.className =
        "respuesta-contenedor";

    const etiquetaRespuesta =
        document.createElement("span");

    etiquetaRespuesta.className =
        "respuesta-etiqueta";
    etiquetaRespuesta.textContent =
        "Respuesta sugerida";

    const textoRespuesta =
        document.createElement("p");

    textoRespuesta.className =
        "respuesta-texto respuesta-cargando";
    textoRespuesta.textContent =
        "Esperando generación de respuesta...";

    const botonRegenerar =
        document.createElement("button");

    botonRegenerar.type = "button";
    botonRegenerar.className =
        "boton-regenerar";
    botonRegenerar.textContent =
        "Generar nuevamente";
    botonRegenerar.hidden = true;

    botonRegenerar.addEventListener(
        "click",
        () => {
            encolarRespuesta(
                pregunta,
                {
                    textoRespuesta,
                    botonRegenerar
                }
            );
        }
    );

    contenedorRespuesta.appendChild(
        etiquetaRespuesta
    );

    contenedorRespuesta.appendChild(
        textoRespuesta
    );

    contenedorRespuesta.appendChild(
        botonRegenerar
    );

    tarjeta.appendChild(cabecera);
    tarjeta.appendChild(texto);
    tarjeta.appendChild(confianza);
    tarjeta.appendChild(contenedorRespuesta);

    listaPreguntas.appendChild(tarjeta);

    return {
        tarjeta,
        texto,
        accionesPregunta,
        textoRespuesta,
        botonRegenerar
    };
}


async function generarRespuesta(
    pregunta,
    elementos
) {
    if (pregunta.eliminada) {
        return;
    }

    const {
        textoRespuesta,
        botonRegenerar
    } = elementos;

    /*
     * Si la pregunta se edita mientras se genera la respuesta,
     * este resultado queda obsoleto: la edición encola otra.
     */
    const textoEnviado = pregunta.texto;

    const sigueVigente = () =>
        !pregunta.eliminada &&
        pregunta.texto === textoEnviado;

    pregunta.estadoRespuesta = "procesando";
    pregunta.textoEnProceso = textoEnviado;

    textoRespuesta.className =
        "respuesta-texto respuesta-cargando";
    textoRespuesta.textContent =
        "Generando respuesta local...";

    botonRegenerar.hidden = true;

    try {
        const respuesta = await fetch(
            "/api/responder",
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    pregunta: textoEnviado,
                    tema:
                        temaClase.value.trim() ||
                        "Programación y tecnología",
                    contexto:
                        transcripcionCompleta.slice(-800)
                })
            }
        );

        const datos = await respuesta.json();

        if (!respuesta.ok) {
            throw new Error(
                datos.detalle ||
                datos.error ||
                "No fue posible generar la respuesta."
            );
        }

        if (!sigueVigente()) {
            return;
        }

        pregunta.respuesta = datos.respuesta;
        pregunta.estadoRespuesta = "completada";

        textoRespuesta.className =
            "respuesta-texto";
        textoRespuesta.textContent =
            datos.respuesta;

    } catch (error) {
        console.error(error);

        if (!sigueVigente()) {
            return;
        }

        pregunta.estadoRespuesta = "error";

        textoRespuesta.className =
            "respuesta-texto respuesta-error";
        textoRespuesta.textContent =
            "No fue posible generar la respuesta.";

    } finally {
        if (sigueVigente()) {
            botonRegenerar.hidden = false;
        }
    }
}

function activarEdicionPregunta(
    pregunta,
    elementos
) {
    const {
        tarjeta,
        texto,
        accionesPregunta,
        textoRespuesta,
        botonRegenerar
    } = elementos;

    /*
     * Evita abrir nuevamente el editor
     * si la pregunta ya está siendo editada.
     */
    if (
        !pregunta ||
        !tarjeta ||
        !texto ||
        tarjeta.classList.contains("editando")
    ) {
        return;
    }

    tarjeta.classList.add("editando");

    /*
     * Ocultamos temporalmente los botones
     * Editar y Eliminar.
     */
    accionesPregunta.hidden = true;

    const editor =
        document.createElement("textarea");

    editor.className = "editor-pregunta";
    editor.rows = 3;
    editor.value = pregunta.texto;

    editor.setAttribute(
        "aria-label",
        "Editar pregunta"
    );

    const accionesEdicion =
        document.createElement("div");

    accionesEdicion.className =
        "acciones-edicion-pregunta";

    const botonGuardar =
        document.createElement("button");

    botonGuardar.type = "button";
    botonGuardar.className =
        "boton-guardar-pregunta";
    botonGuardar.textContent = "Guardar";

    const botonCancelar =
        document.createElement("button");

    botonCancelar.type = "button";
    botonCancelar.className =
        "boton-cancelar-edicion";
    botonCancelar.textContent = "Cancelar";

    /*
     * Restaura la tarjeta al modo normal.
     */
    const restaurarVista = () => {
        texto.innerHTML = "";
        texto.textContent = pregunta.texto;

        tarjeta.classList.remove("editando");
        accionesPregunta.hidden = false;
    };

    botonCancelar.addEventListener(
        "click",
        restaurarVista
    );

    botonGuardar.addEventListener(
        "click",
        () => {
            const nuevoTexto =
                normalizarEspacios(
                    editor.value
                );

            if (!nuevoTexto) {
                mostrarMensaje(
                    "La pregunta no puede quedar vacía.",
                    "mensaje-error"
                );

                editor.focus();
                return;
            }

            const textoFinal =
                formatearPregunta(nuevoTexto);

            if (textoFinal === pregunta.texto) {
                restaurarVista();
                return;
            }

            /*
             * Actualiza el objeto almacenado en
             * preguntasDetectadas y descarta la respuesta
             * anterior, que ya no corresponde.
             */
            pregunta.texto = textoFinal;
            pregunta.editada = true;
            pregunta.respuesta = "";
            pregunta.estadoRespuesta = "pendiente";

            restaurarVista();

            encolarRespuesta(
                pregunta,
                {
                    textoRespuesta,
                    botonRegenerar
                }
            );

            mostrarMensaje(
                "La pregunta fue actualizada. " +
                "Se generará una nueva respuesta.",
                "mensaje-correcto"
            );
        }
    );

    /*
     * Ctrl + Enter guarda.
     * Escape cancela.
     */
    editor.addEventListener(
        "keydown",
        (evento) => {
            if (
                evento.key === "Enter" &&
                (
                    evento.ctrlKey ||
                    evento.metaKey
                )
            ) {
                evento.preventDefault();
                botonGuardar.click();
            }

            if (evento.key === "Escape") {
                evento.preventDefault();
                botonCancelar.click();
            }
        }
    );

    accionesEdicion.appendChild(
        botonGuardar
    );

    accionesEdicion.appendChild(
        botonCancelar
    );

    texto.innerHTML = "";
    texto.appendChild(editor);
    texto.appendChild(accionesEdicion);

    editor.focus();

    editor.setSelectionRange(
        editor.value.length,
        editor.value.length
    );
}

function solicitarEliminacionPregunta(
    preguntaId
) {
    const pregunta = preguntasDetectadas.find(
        (elemento) =>
            elemento.id === preguntaId
    );

    if (!pregunta) {
        return;
    }

    const confirmacion = window.confirm(
        "¿Deseas eliminar esta pregunta y su respuesta?\n\n" +
        pregunta.texto
    );

    if (confirmacion) {
        eliminarPregunta(preguntaId);
    }
}


function eliminarPregunta(preguntaId) {
    const indice = preguntasDetectadas.findIndex(
        (pregunta) =>
            pregunta.id === preguntaId
    );

    if (indice === -1) {
        return;
    }

    preguntasDetectadas[indice].eliminada = true;
    preguntasDetectadas.splice(indice, 1);

    const tarjeta = listaPreguntas.querySelector(
        `[data-pregunta-id="${preguntaId}"]`
    );

    if (tarjeta) {
        tarjeta.remove();
    }

    colaRespuestas = colaRespuestas.filter(
        (elemento) =>
            elemento.pregunta.id !== preguntaId
    );

    renumerarPreguntas();
    actualizarContadores();

    if (preguntasDetectadas.length === 0) {
        mostrarEstadoSinPreguntas();
    }

    mostrarMensaje(
        "La pregunta fue eliminada.",
        "mensaje-correcto"
    );
}


function renumerarPreguntas() {
    preguntasDetectadas.forEach(
        (pregunta, indice) => {
            pregunta.numero = indice + 1;

            const tarjeta =
                listaPreguntas.querySelector(
                    `[data-pregunta-id="${pregunta.id}"]`
                );

            const numero = tarjeta?.querySelector(
                ".pregunta-numero"
            );

            if (numero) {
                numero.textContent =
                    `Pregunta ${pregunta.numero}`;
            }
        }
    );
}


function mostrarEstadoSinPreguntas() {
    primeraPregunta = true;

    listaPreguntas.innerHTML = `
        <div class="contenido-vacio">
            <span class="icono-vacio">?</span>
            <p>Las preguntas aparecerán aquí.</p>
        </div>
    `;
}


function separarEnOraciones(texto) {
    return texto
        .split(/(?<=[.!?])\s+|\n+/)
        .map((parte) => parte.trim())
        .filter((parte) => parte.length >= 5);
}


function formatearPregunta(texto) {
    let resultado = texto
        .replace(/^[,.;:\s]+/, "")
        .replace(/[.!;,:\s]+$/, "")
        .trim();

    if (!resultado) {
        return "";
    }

    resultado =
        resultado.charAt(0).toUpperCase() +
        resultado.slice(1);

    if (!resultado.startsWith("¿")) {
        resultado = `¿${resultado}`;
    }

    if (!resultado.endsWith("?")) {
        resultado = `${resultado}?`;
    }

    return resultado;
}


function convertirConfianza(valor) {
    if (valor >= 85) {
        return "Alta";
    }

    if (valor >= 65) {
        return "Media";
    }

    return "Baja";
}


function preguntasSonSimilares(
    textoA,
    textoB
) {
    if (textoA === textoB) {
        return true;
    }

    if (
        textoA.length >= 15 &&
        textoB.length >= 15 &&
        (
            textoA.includes(textoB) ||
            textoB.includes(textoA)
        )
    ) {
        return true;
    }

    const palabrasA = new Set(textoA.split(/\s+/));
    const palabrasB = new Set(textoB.split(/\s+/));

    const coincidencias = [
        ...palabrasA
    ].filter(
        (palabra) =>
            palabra.length > 3 &&
            palabrasB.has(palabra)
    );

    const referencia = Math.min(
        palabrasA.size,
        palabrasB.size
    );

    return (
        referencia > 0 &&
        coincidencias.length / referencia >= 0.75
    );
}


function generarIdPregunta() {
    if (
        window.crypto &&
        typeof window.crypto.randomUUID === "function"
    ) {
        return window.crypto.randomUUID();
    }

    return (
        `${Date.now()}-` +
        Math.random().toString(16).slice(2)
    );
}


function eliminarSuperposicion(
    textoAnterior,
    textoNuevo
) {
    const nuevoLimpio = textoNuevo.trim();

    if (!textoAnterior.trim()) {
        return nuevoLimpio;
    }

    const anteriores =
        textoAnterior.trim().split(/\s+/);

    const nuevas =
        nuevoLimpio.split(/\s+/);

    const maximo = Math.min(
        30,
        anteriores.length,
        nuevas.length
    );

    for (
        let cantidad = maximo;
        cantidad >= 2;
        cantidad--
    ) {
        const finalAnterior = anteriores
            .slice(-cantidad)
            .map(normalizarPalabra);

        const inicioNuevo = nuevas
            .slice(0, cantidad)
            .map(normalizarPalabra);

        const coincide = finalAnterior.every(
            (palabra, indice) =>
                palabra === inicioNuevo[indice]
        );

        if (coincide) {
            return nuevas
                .slice(cantidad)
                .join(" ")
                .trim();
        }
    }

    return nuevoLimpio;
}


function normalizarPalabra(palabra) {
    return palabra
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[.,;:¿?¡!()[\]{}"'']/g, "")
        .trim();
}


function normalizarTextoComparacion(texto) {
    return texto
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[¿?¡!.,;:()[\]{}"'']/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}


function limpiarTextoPregunta(texto) {
    return texto
        .replace(/\s+/g, " ")
        .replace(/^[.,;:\-\s]+/, "")
        .trim();
}


function normalizarEspacios(texto) {
    return texto
        .replace(/\s+/g, " ")
        .trim();
}


function unirTexto(anterior, nuevo) {
    if (!anterior.trim()) {
        return nuevo.trim();
    }

    return `${anterior.trim()} ${nuevo.trim()}`;
}


function obtenerTipoMime() {
    const tipos = [
        "audio/webm;codecs=opus",
        "audio/webm",
        "audio/ogg;codecs=opus",
        "audio/ogg"
    ];

    return tipos.find(
        (tipo) =>
            MediaRecorder.isTypeSupported(tipo)
    ) || "";
}


function detenerCaptura() {
    if (!capturaActiva) {
        return;
    }

    capturaActiva = false;

    if (intervaloGrabacion !== null) {
        clearInterval(intervaloGrabacion);
        intervaloGrabacion = null;
    }

    grabadoresActivos.forEach((grabador) => {
        if (grabador.state === "recording") {
            grabador.stop();
        }
    });

    detenerPistas();

    btnIniciar.disabled = false;
    btnDetener.disabled = true;

    fuenteAudio.disabled = false;
    duracionFragmento.disabled = false;

    informacionCaptura.textContent =
        "La captura está detenida.";

    /*
     * El texto retenido no se analiza aquí: los últimos
     * fragmentos aún se están transcribiendo y pueden
     * completarlo. Se analiza al vaciarse la cola o, como
     * máximo, al cumplirse TIEMPO_MAXIMO_BUFFER_MS.
     */
    if (!procesandoCola && colaFragmentos.length === 0) {
        programarVaciadoBuffer();
    }

    mostrarMensaje(
        "La captura se detuvo. Los fragmentos pendientes " +
        "seguirán procesándose.",
        "mensaje-informativo"
    );
}


function detenerPistas() {
    if (!streamCaptura) {
        return;
    }

    streamCaptura.getTracks().forEach(
        (pista) => pista.stop()
    );

    streamCaptura = null;
}


function limpiarTodo() {
    if (
        capturaActiva ||
        totalPendientes > 0 ||
        procesandoCola
    ) {
        mostrarMensaje(
            "Detén la captura y espera el procesamiento.",
            "mensaje-informativo"
        );

        return;
    }

    /*
     * Invalida los análisis y respuestas que sigan en curso
     * para que no agreguen resultados después de limpiar.
     */
    sesion++;

    preguntasDetectadas.forEach((pregunta) => {
        pregunta.eliminada = true;
    });

    cancelarVaciadoBuffer();

    textoTranscripcion.innerHTML = `
        <div class="contenido-vacio">
            <p>La transcripción aparecerá aquí.</p>
        </div>
    `;

    mostrarEstadoSinPreguntas();

    totalProcesados = 0;
    totalPendientes = 0;
    numeroFragmento = 0;

    primeraTranscripcion = true;

    transcripcionCompleta = "";
    preguntasDetectadas = [];

    bufferDeteccion = "";
    horaBuffer = "";

    colaFragmentos = [];
    colaDeteccion = [];
    colaRespuestas = [];

    actualizarContadores();

    mostrarMensaje(
        "La información fue eliminada.",
        "mensaje-informativo"
    );
}


async function copiarTranscripcion() {
    if (!transcripcionCompleta.trim()) {
        mostrarMensaje(
            "No existe una transcripción para copiar.",
            "mensaje-informativo"
        );
        return;
    }

    await navigator.clipboard.writeText(
        transcripcionCompleta
    );

    mostrarMensaje(
        "Transcripción copiada.",
        "mensaje-correcto"
    );
}


async function copiarPreguntas() {
    const texto = generarTextoPreguntas();

    if (!texto) {
        mostrarMensaje(
            "No existen preguntas para copiar.",
            "mensaje-informativo"
        );
        return;
    }

    await navigator.clipboard.writeText(texto);

    mostrarMensaje(
        "Preguntas copiadas.",
        "mensaje-correcto"
    );
}


function descargarTranscripcion() {
    if (!transcripcionCompleta.trim()) {
        mostrarMensaje(
            "No existe una transcripción para descargar.",
            "mensaje-informativo"
        );
        return;
    }

    descargarArchivoTexto(
        transcripcionCompleta,
        `transcripcion-${obtenerFechaArchivo()}.txt`
    );
}


function descargarPreguntas() {
    const texto = generarTextoPreguntas();

    if (!texto) {
        mostrarMensaje(
            "No existen preguntas para descargar.",
            "mensaje-informativo"
        );
        return;
    }

    descargarArchivoTexto(
        texto,
        `preguntas-${obtenerFechaArchivo()}.txt`
    );
}


function generarTextoPreguntas() {
    return preguntasDetectadas
        .map((pregunta) => {
            const respuesta = pregunta.respuesta
                ? `\nRespuesta: ${pregunta.respuesta}`
                : "\nRespuesta: pendiente";

            return (
                `${pregunta.numero}. ` +
                `[${pregunta.hora}] ` +
                pregunta.texto +
                respuesta
            );
        })
        .join("\n\n");
}


function descargarArchivoTexto(
    contenido,
    nombre
) {
    const archivo = new Blob(
        [contenido],
        {
            type: "text/plain;charset=utf-8"
        }
    );

    const url = URL.createObjectURL(archivo);
    const enlace = document.createElement("a");

    enlace.href = url;
    enlace.download = nombre;

    document.body.appendChild(enlace);
    enlace.click();
    enlace.remove();

    URL.revokeObjectURL(url);
}


function obtenerHoraActual() {
    return new Intl.DateTimeFormat(
        "es-CL",
        {
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit"
        }
    ).format(new Date());
}


function obtenerFechaArchivo() {
    const fecha = new Date();

    const anio = fecha.getFullYear();

    const mes = String(
        fecha.getMonth() + 1
    ).padStart(2, "0");

    const dia = String(
        fecha.getDate()
    ).padStart(2, "0");

    const hora = String(
        fecha.getHours()
    ).padStart(2, "0");

    const minuto = String(
        fecha.getMinutes()
    ).padStart(2, "0");

    return `${anio}-${mes}-${dia}-${hora}-${minuto}`;
}


function actualizarContadores() {
    contadorFragmentos.textContent =
        `${totalProcesados} procesados`;

    fragmentosPendientes.textContent =
        `${totalPendientes} pendientes`;

    contadorPreguntas.textContent =
        preguntasDetectadas.length === 1
            ? "1 pregunta"
            : `${preguntasDetectadas.length} preguntas`;

    resumenProcesados.textContent =
        totalProcesados;

    resumenPendientes.textContent =
        totalPendientes;

    resumenPreguntas.textContent =
        preguntasDetectadas.length;
}


function cambiarEstado(texto, clase) {
    estado.textContent = texto;
    estado.className = `estado ${clase}`;
}


function mostrarMensaje(texto, clase) {
    mensaje.textContent = texto;
    mensaje.className = `mensaje ${clase}`;
}


function limpiarMensajeError() {
    mensaje.classList.remove("mensaje-error");
}