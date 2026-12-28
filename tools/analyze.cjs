/**
 * Stove Regulation - JavaScript Analyzer
 *
 * Analyse syntaxique des sources JavaScript avec Acorn.
 * Communication par les flux standards.
 */

"use strict";

const fs = require("node:fs");
const acorn = require("acorn");

// ============================================================
// Main
// ============================================================

function main() {
    // Read binary data from standard input.
    const input = fs.readFileSync(0);

    // Decode and validate UTF-8 source.
    const decoder = new TextDecoder("utf-8", {
        fatal: true,
        ignoreBOM: true,
    });

    const source = decoder.decode(input);

    // Parse JavaScript source.
    const ast = acorn.parse(source, {
        ecmaVersion: 2020,
        sourceType: "script",
    });

    // Return the syntax tree as JSON.
    process.stdout.write(JSON.stringify(ast));
}

// ============================================================
// Execution
// ============================================================

try {
    main();
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}
