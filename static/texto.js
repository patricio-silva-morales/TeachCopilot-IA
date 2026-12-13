/*
 * Funciones puras de procesamiento de texto: detección de preguntas,
 * normalización y unión de fragmentos. No usan el DOM, por lo que se
 * pueden probar en Node (tests/texto.test.js).
 *
 * Se carga como script clásico antes de app.js: sus declaraciones
 * quedan disponibles para app.js en el ámbito global.
 */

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

    /*
     * Los patrones están sin tildes: se comparan con el texto
     * normalizado («sería» → «seria», «qué» → «que»).
     */
    return terminacionesIncompletas.some(
        (patron) => patron.test(normalizado)
    );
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
        .replace(/[.,;:¿?¡!()[\]{}"'‘’“”«»]/g, "")
        .trim();
}


function normalizarTextoComparacion(texto) {
    return texto
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[¿?¡!.,;:()[\]{}"'‘’“”«»]/g, " ")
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


if (typeof module !== "undefined" && module.exports) {
    module.exports = {
        FRASES_DEL_PROFESOR,
        terminaComoOracion,
        pareceTextoCortado,
        pareceIntervencionAmbigua,
        evaluarPreguntaConReglas,
        separarEnOraciones,
        formatearPregunta,
        convertirConfianza,
        preguntasSonSimilares,
        eliminarSuperposicion,
        normalizarPalabra,
        normalizarTextoComparacion,
        limpiarTextoPregunta,
        normalizarEspacios,
        unirTexto
    };
}
