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
 * se analiza igual pasado este tiempo sin texto nuevo. Nunca
 * es menor que dos fragmentos: con un valor fijo, un Whisper
 * atrasado podía partir una pregunta en dos.
 */
const TIEMPO_MINIMO_BUFFER_MS = 20000;

/*
 * Si el temporizador de grabación se dispara con más de este
 * factor de retraso, el navegador lo está limitando (por
 * ejemplo, por estar la pestaña en segundo plano).
 */
const FACTOR_RETRASO_TEMPORIZADOR = 1.5;

const CLAVE_ALMACENAMIENTO = "asistente-docente:sesion";
const VERSION_ALMACENAMIENTO = 1;

/*
 * Tasa suficiente para voz: Whisper trabaja a 16 kHz.
 */
const BITS_POR_SEGUNDO_AUDIO = 64000;

/*
 * Con esta cantidad de fragmentos en espera se avisa que
 * la transcripción no alcanza a seguir el tiempo real.
 */
const LIMITE_FRAGMENTOS_ATRASADOS = 3;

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
let fragmentosTranscripcion = [];
let preguntasDetectadas = [];

let ultimoAvisoClasificador = 0;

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

/*
 * La sesión se guarda en localStorage; aun así se avisa antes de
 * salir si hay audio grabándose o procesándose, porque eso no se
 * puede recuperar.
 */
window.addEventListener("beforeunload", (evento) => {
    if (
        capturaActiva ||
        totalPendientes > 0 ||
        procesandoDeteccion ||
        procesandoRespuestas
    ) {
        evento.preventDefault();
        evento.returnValue = "";
    }
});

restaurarEstado();
comprobarServicios();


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

    let ultimoDisparo = performance.now();

    intervaloGrabacion = window.setInterval(() => {
        if (!capturaActiva) {
            return;
        }

        /*
         * Si el navegador retrasa el temporizador, quedarían
         * huecos sin grabar entre fragmentos: se avisa.
         */
        const ahora = performance.now();
        const transcurrido = ahora - ultimoDisparo;
        ultimoDisparo = ahora;

        if (
            transcurrido >
            intervaloMs * FACTOR_RETRASO_TEMPORIZADOR
        ) {
            mostrarMensaje(
                "El navegador retrasó la grabación " +
                `${Math.round(transcurrido / 1000)} s en lugar de ` +
                `${Math.round(intervaloMs / 1000)} s; puede ` +
                "faltar audio. Si la pestaña estaba en segundo " +
                "plano, prueba en una ventana aparte y visible.",
                "mensaje-advertencia"
            );
        }

        crearGrabadorTemporal(
            intervaloMs + SUPERPOSICION_MS
        );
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
        audioBitsPerSecond: BITS_POR_SEGUNDO_AUDIO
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
            "mensaje-advertencia"
        );
    }

    /*
     * Viene texto que puede continuar la intervención retenida:
     * el plazo máximo se cuenta desde ahora.
     */
    if (bufferDeteccion) {
        programarVaciadoBuffer();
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

    const horaActual = obtenerHoraActual();

    const parrafo = mostrarFragmentoTranscripcion(
        horaActual,
        textoSinRepeticion
    );

    fragmentosTranscripcion.push({
        hora: horaActual,
        texto: textoSinRepeticion
    });

    transcripcionCompleta = unirTexto(
        transcripcionCompleta,
        textoSinRepeticion
    );

    guardarEstado();

    agregarIntervencionACola(
        textoSinRepeticion,
        horaActual
    );

    parrafo.scrollIntoView({
        behavior: "smooth",
        block: "end"
    });
}


function mostrarFragmentoTranscripcion(horaTexto, texto) {
    if (primeraTranscripcion) {
        textoTranscripcion.innerHTML = "";
        primeraTranscripcion = false;
    }

    const parrafo = document.createElement("p");
    parrafo.className = "fragmento";

    const hora = document.createElement("span");
    hora.className = "hora";
    hora.textContent = horaTexto;

    const contenido = document.createElement("span");
    contenido.textContent = texto;

    parrafo.appendChild(hora);
    parrafo.appendChild(contenido);

    textoTranscripcion.appendChild(parrafo);

    return parrafo;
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
        obtenerTiempoMaximoBuffer()
    );
}


function obtenerTiempoMaximoBuffer() {
    const fragmentoMs = Number(duracionFragmento.value) || 0;

    return Math.max(
        TIEMPO_MINIMO_BUFFER_MS,
        2 * (fragmentoMs + SUPERPOSICION_MS)
    );
}


function cancelarVaciadoBuffer() {
    if (temporizadorBuffer !== null) {
        clearTimeout(temporizadorBuffer);
        temporizadorBuffer = null;
    }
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

        /*
         * Antes el fallo era silencioso y las preguntas indirectas
         * se perdían sin aviso. Se avisa como máximo una vez por
         * minuto para no tapar otros mensajes.
         */
        const ahora = Date.now();

        if (ahora - ultimoAvisoClasificador > 60000) {
            ultimoAvisoClasificador = ahora;

            mostrarMensaje(
                "No se pudo analizar una posible pregunta indirecta: " +
                error.message,
                "mensaje-advertencia"
            );
        }
    }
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
        eliminada: false,
        /*
         * Contexto del momento en que se hizo la pregunta: si la
         * respuesta espera en la cola, la clase ya habrá avanzado.
         */
        contexto: transcripcionCompleta.slice(-800)
    };

    preguntasDetectadas.push(pregunta);

    const elementos = mostrarPregunta(pregunta);

    actualizarContadores();
    guardarEstado();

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
                        pregunta.contexto ??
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

        guardarEstado();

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
            guardarEstado();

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
    guardarEstado();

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
     * máximo, al cumplirse obtenerTiempoMaximoBuffer().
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
    fragmentosTranscripcion = [];
    preguntasDetectadas = [];

    bufferDeteccion = "";
    horaBuffer = "";

    colaFragmentos = [];
    colaDeteccion = [];
    colaRespuestas = [];

    actualizarContadores();
    borrarEstadoGuardado();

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

    await copiarAlPortapapeles(
        transcripcionCompleta,
        "Transcripción copiada."
    );
}


/*
 * El portapapeles puede fallar (permiso denegado, página sin foco).
 */
async function copiarAlPortapapeles(texto, mensajeCorrecto) {
    try {
        await navigator.clipboard.writeText(texto);

        mostrarMensaje(mensajeCorrecto, "mensaje-correcto");
    } catch (error) {
        console.error(error);

        mostrarMensaje(
            "No fue posible copiar al portapapeles. " +
            "Usa el botón de descarga.",
            "mensaje-error"
        );
    }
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

    await copiarAlPortapapeles(
        texto,
        "Preguntas copiadas."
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
    mensaje.classList.remove(
        "mensaje-error",
        "mensaje-advertencia"
    );
}

// ---------------------------------------------------------
// PERSISTENCIA DE LA SESIÓN
// ---------------------------------------------------------
/*
 * La transcripción y las preguntas se guardan en localStorage para
 * que una recarga o un cierre accidental no borre la clase.
 */

function guardarEstado() {
    const datos = {
        version: VERSION_ALMACENAMIENTO,
        guardado: Date.now(),
        tema: temaClase.value,
        fragmentos: fragmentosTranscripcion,
        preguntas: preguntasDetectadas.map((pregunta) => ({
            id: pregunta.id,
            texto: pregunta.texto,
            hora: pregunta.hora,
            confianza: pregunta.confianza,
            respuesta: pregunta.respuesta,
            editada: Boolean(pregunta.editada),
            contexto: pregunta.contexto || ""
        }))
    };

    try {
        localStorage.setItem(
            CLAVE_ALMACENAMIENTO,
            JSON.stringify(datos)
        );
    } catch (error) {
        /*
         * Cuota llena o almacenamiento bloqueado: la aplicación
         * sigue funcionando, solo sin respaldo.
         */
        console.warn("No fue posible guardar la sesión:", error);
    }
}


function borrarEstadoGuardado() {
    try {
        localStorage.removeItem(CLAVE_ALMACENAMIENTO);
    } catch (error) {
        console.warn("No fue posible borrar la sesión:", error);
    }
}


function restaurarEstado() {
    let datos;

    try {
        datos = JSON.parse(
            localStorage.getItem(CLAVE_ALMACENAMIENTO) || "null"
        );
    } catch (error) {
        console.warn("Sesión guardada ilegible:", error);
        borrarEstadoGuardado();
        return;
    }

    if (
        !datos ||
        datos.version !== VERSION_ALMACENAMIENTO
    ) {
        return;
    }

    const fragmentos = Array.isArray(datos.fragmentos)
        ? datos.fragmentos
        : [];

    const preguntas = Array.isArray(datos.preguntas)
        ? datos.preguntas
        : [];

    if (fragmentos.length === 0 && preguntas.length === 0) {
        return;
    }

    if (typeof datos.tema === "string" && datos.tema) {
        temaClase.value = datos.tema;
    }

    fragmentos.forEach((fragmento) => {
        const texto = String(fragmento.texto || "");
        const hora = String(fragmento.hora || "");

        if (!texto) {
            return;
        }

        mostrarFragmentoTranscripcion(hora, texto);
        fragmentosTranscripcion.push({ hora, texto });
        transcripcionCompleta = unirTexto(
            transcripcionCompleta,
            texto
        );
    });

    preguntas.forEach((guardada) => {
        const texto = String(guardada.texto || "");

        if (!texto) {
            return;
        }

        const respuesta = String(guardada.respuesta || "");

        const pregunta = {
            id: String(guardada.id || generarIdPregunta()),
            numero: preguntasDetectadas.length + 1,
            texto,
            hora: String(guardada.hora || ""),
            confianza: String(guardada.confianza || ""),
            respuesta,
            estadoRespuesta: respuesta ? "completada" : "pendiente",
            editada: Boolean(guardada.editada),
            eliminada: false,
            contexto: String(guardada.contexto || "")
        };

        preguntasDetectadas.push(pregunta);

        const { textoRespuesta, botonRegenerar } =
            mostrarPregunta(pregunta);

        /*
         * Las respuestas que quedaron pendientes no se generan
         * solas al recargar: el docente decide si las pide.
         */
        textoRespuesta.className = respuesta
            ? "respuesta-texto"
            : "respuesta-texto respuesta-error";
        textoRespuesta.textContent = respuesta ||
            "La respuesta no alcanzó a generarse.";
        botonRegenerar.hidden = false;
    });

    actualizarContadores();

    const fecha = new Intl.DateTimeFormat("es-CL", {
        dateStyle: "short",
        timeStyle: "short"
    }).format(new Date(datos.guardado || Date.now()));

    mostrarMensaje(
        `Se restauró la sesión guardada el ${fecha} ` +
        `(${preguntasDetectadas.length} preguntas). ` +
        "Usa «Limpiar todo» para empezar de cero.",
        "mensaje-informativo"
    );
}


// ---------------------------------------------------------
// COMPROBACIÓN DE SERVICIOS
// ---------------------------------------------------------

async function comprobarServicios() {
    try {
        const respuesta = await fetch("/api/estado");
        const datos = await respuesta.json();

        if (!datos.ollama) {
            mostrarMensaje(
                "Ollama no responde: se transcribirá la clase, " +
                "pero no se podrán analizar preguntas ni generar " +
                "respuestas. Inícialo con «ollama serve».",
                "mensaje-advertencia"
            );
            return;
        }

        if (datos.modelos_faltantes.length > 0) {
            mostrarMensaje(
                "Faltan modelos de Ollama: " +
                datos.modelos_faltantes.join(", ") +
                ". Revisa la sección de instalación del README.",
                "mensaje-advertencia"
            );
        }
    } catch (error) {
        console.error(
            "No fue posible comprobar los servicios:",
            error
        );
    }
}
