/*
 * Pruebas de static/texto.js con el ejecutor integrado de Node (18+).
 *
 * Ejecutar desde la raíz del proyecto:
 *     node --test tests/texto.test.js
 */

const { test } = require("node:test");
const assert = require("node:assert/strict");

const texto = require("../static/texto.js");


test("las frases del profesor no se registran como preguntas", () => {
    const frases = [
        "¿Se entiende?",
        "¿Alguna duda?",
        "Ya, ¿quedó claro hasta aquí?",
        "¿Me escuchan bien?",
        "Chicos, ¿se ve mi pantalla?",
        "¿Alguien terminó el ejercicio?",
        "¿Ustedes ya instalaron Python?"
    ];

    for (const frase of frases) {
        const resultado = texto.evaluarPreguntaConReglas(frase);
        assert.ok(
            resultado.puntaje < 5,
            `${frase} obtuvo ${resultado.puntaje}`
        );
    }
});


test("las preguntas de estudiantes sí se registran", () => {
    const frases = [
        "¿Cuál es la diferencia entre for y while?",
        "Profesor, ¿cómo funciona el range?",
        "¿Se puede usar while con listas?",
        "¿Se entiende mejor con un for o con un while?"
    ];

    for (const frase of frases) {
        const resultado = texto.evaluarPreguntaConReglas(frase);
        assert.ok(
            resultado.puntaje >= 5,
            `${frase} obtuvo ${resultado.puntaje}`
        );
    }
});


test("las afirmaciones sin signos no superan el umbral", () => {
    for (const frase of [
        "Como les dije, el for recorre listas.",
        "Cuando usamos while, el ciclo se repite."
    ]) {
        assert.ok(texto.evaluarPreguntaConReglas(frase).puntaje < 5);
    }
});


test("detecta textos cortados aunque lleven tildes", () => {
    assert.equal(texto.pareceTextoCortado("Profesor, ¿de qué manera"), true);
    assert.equal(texto.pareceTextoCortado("Y en qué casos"), true);
    assert.equal(texto.pareceTextoCortado("Entonces sería mejor usar"), true);
    assert.equal(texto.pareceTextoCortado("El ciclo termina aquí"), false);
});


test("una oración con puntuación final se considera completa", () => {
    assert.equal(texto.terminaComoOracion("¿Qué es una lista?"), true);
    assert.equal(texto.terminaComoOracion("no entendí cuándo se usa"), false);
});


test("normalización quita tildes y todo tipo de comillas", () => {
    assert.equal(
        texto.normalizarTextoComparacion("“Hola” «for» ‘while’ ¿Qué?"),
        "hola for while que"
    );
    assert.equal(texto.normalizarPalabra("«Función»"), "funcion");
});


test("elimina las palabras repetidas por la superposición", () => {
    assert.equal(
        texto.eliminarSuperposicion(
            "el ciclo while se repite mientras la condición",
            "mientras la condición sea verdadera"
        ),
        "sea verdadera"
    );
    assert.equal(
        texto.eliminarSuperposicion("", "texto nuevo"),
        "texto nuevo"
    );
});


test("formatearPregunta agrega signos de interrogación", () => {
    assert.equal(
        texto.formatearPregunta("qué es una tupla."),
        "¿Qué es una tupla?"
    );
});


test("detecta preguntas duplicadas", () => {
    const a = texto.normalizarTextoComparacion(
        "¿Cuál es la diferencia entre for y while?"
    );
    const b = texto.normalizarTextoComparacion(
        "Cuál es la diferencia entre for y while"
    );
    const c = texto.normalizarTextoComparacion(
        "¿Cuál es la diferencia entre lista y tupla?"
    );

    assert.equal(texto.preguntasSonSimilares(a, b), true);
    assert.equal(texto.preguntasSonSimilares(a, c), false);
});
