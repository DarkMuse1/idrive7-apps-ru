#!/usr/bin/env node
'use strict';
/**
 * Node 8.16.2 (ES2017) syntax & runtime-API compatibility verifier for BMW MGU OAP apps.
 *
 * Zero external dependencies. Performs:
 *   1. Standard JS syntax validation via `vm.Script`.
 *   2. Lexer-aware stripping of comments, string literals, template text, and regex literals.
 *   3. Rejection of post-ES2017 syntax & Node 10+ runtime APIs that crash on MGU Node 8.16.2.
 *
 * Exports: { stripForSyntaxScan, checkSource, checkFiles }
 */

const fs = require('fs');
const vm = require('vm');

const REGEX_PREV_KEYWORDS = new Set([
    'return', 'case', 'throw', 'delete', 'void', 'typeof', 'yield', 'await',
    'in', 'instanceof', 'of', 'new', 'else', 'do',
]);

/**
 * Strip comments, single/double-quoted strings, template literal static parts
 * (preserving `${ ... }` expressions), and regex bodies into whitespace/empty
 * literals so downstream syntax/API checks never false-positive on comments or strings.
 * Preserves line numbers for clear diagnostics.
 */
function stripForSyntaxScan(src) {
    const out = [];
    const regexes = [];
    const len = src.length;
    let i = 0;
    let lastSig = '';       // last non-whitespace punctuation or identifier token
    const tmplBraceDepths = [];
    let braceDepth = 0;

    function isIdentStart(ch) {
        return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_' || ch === '$';
    }
    function isIdentPart(ch) {
        return isIdentStart(ch) || (ch >= '0' && ch <= '9');
    }
    function canStartRegex() {
        if (!lastSig) return true;
        if (REGEX_PREV_KEYWORDS.has(lastSig)) return true;
        const lastCh = lastSig[lastSig.length - 1];
        if (isIdentPart(lastCh) || lastCh === ')' || lastCh === ']' || lastCh === '"' || lastCh === "'" || lastCh === '`') {
            return false;
        }
        return true;
    }

    while (i < len) {
        const ch = src[i];
        const next = i + 1 < len ? src[i + 1] : '';

        // Line comment
        if (ch === '/' && next === '/') {
            out.push('  ');
            i += 2;
            while (i < len && src[i] !== '\n') {
                out.push(' ');
                i++;
            }
            continue;
        }

        // Block comment
        if (ch === '/' && next === '*') {
            out.push('  ');
            i += 2;
            while (i < len) {
                if (src[i] === '*' && src[i + 1] === '/') {
                    out.push('  ');
                    i += 2;
                    break;
                }
                out.push(src[i] === '\n' ? '\n' : ' ');
                i++;
            }
            continue;
        }

        // Single or double quoted string
        if (ch === "'" || ch === '"') {
            const quote = ch;
            out.push(quote);
            i++;
            while (i < len) {
                const c = src[i];
                if (c === '\\' && i + 1 < len) {
                    out.push(src[i + 1] === '\n' ? '\n' : ' ');
                    i += 2;
                    continue;
                }
                if (c === quote) {
                    out.push(quote);
                    i++;
                    break;
                }
                out.push(c === '\n' ? '\n' : ' ');
                i++;
            }
            lastSig = quote;
            continue;
        }

        // Template literal start
        if (ch === '`') {
            out.push('`');
            i++;
            while (i < len) {
                const c = src[i];
                if (c === '\\' && i + 1 < len) {
                    out.push(src[i + 1] === '\n' ? '\n' : ' ');
                    i += 2;
                    continue;
                }
                if (c === '$' && src[i + 1] === '{') {
                    out.push('${');
                    braceDepth++;
                    tmplBraceDepths.push(braceDepth);
                    lastSig = '{';
                    i += 2;
                    break;
                }
                if (c === '`') {
                    out.push('`');
                    lastSig = '`';
                    i++;
                    break;
                }
                out.push(c === '\n' ? '\n' : ' ');
                i++;
            }
            continue;
        }

        // Closing brace that returns into a template literal
        if (ch === '}' && tmplBraceDepths.length > 0 && tmplBraceDepths[tmplBraceDepths.length - 1] === braceDepth) {
            tmplBraceDepths.pop();
            braceDepth--;
            out.push('}');
            i++;
            while (i < len) {
                const c = src[i];
                if (c === '\\' && i + 1 < len) {
                    out.push(src[i + 1] === '\n' ? '\n' : ' ');
                    i += 2;
                    continue;
                }
                if (c === '$' && src[i + 1] === '{') {
                    out.push('${');
                    braceDepth++;
                    tmplBraceDepths.push(braceDepth);
                    lastSig = '{';
                    i += 2;
                    break;
                }
                if (c === '`') {
                    out.push('`');
                    lastSig = '`';
                    i++;
                    break;
                }
                out.push(c === '\n' ? '\n' : ' ');
                i++;
            }
            continue;
        }

        // Regex literal
        if (ch === '/' && canStartRegex()) {
            const startIdx = i;
            let j = i + 1;
            let inClass = false;
            let validRegex = false;
            while (j < len) {
                const c = src[j];
                if (c === '\n' || c === '\r') break;
                if (c === '\\' && j + 1 < len) {
                    j += 2;
                    continue;
                }
                if (c === '[') inClass = true;
                else if (c === ']') inClass = false;
                else if (c === '/' && !inClass) {
                    validRegex = true;
                    j++;
                    while (j < len && /[a-zA-Z]/.test(src[j])) j++;
                    break;
                }
                j++;
            }
            if (validRegex) {
                const body = src.slice(startIdx, j);
                regexes.push({ body, index: startIdx });
                // Replace regex body with harmless placeholder so regex metacharacters
                // (e.g. /foo?.bar/ or /(?:x)?.y/) never trigger JS operator checks.
                out.push('/ /');
                lastSig = '/';
                i = j;
                continue;
            }
        }

        if (ch === '{') braceDepth++;
        else if (ch === '}' && braceDepth > 0) braceDepth--;

        // Identifier / keyword
        if (isIdentStart(ch)) {
            let j = i + 1;
            while (j < len && isIdentPart(src[j])) j++;
            const word = src.slice(i, j);
            out.push(word);
            lastSig = word;
            i = j;
            continue;
        }

        out.push(ch);
        if (ch !== ' ' && ch !== '\t' && ch !== '\r' && ch !== '\n') {
            lastSig = ch;
        }
        i++;
    }

    return { code: out.join(''), regexes };
}

const CODE_CHECKS = [
    { re: /\?\.(?!\d)/, msg: 'uses ES2020 optional chaining (?.)' },
    { re: /\?\?=?/, msg: 'uses ES2020/ES2021 nullish coalescing (?? / ??=)' },
    { re: /&&=|\|\|=/, msg: 'uses ES2021 logical assignment (&&= / ||=)' },
    { re: /\bcatch\s*\{/, msg: 'uses ES2019 optional catch binding (catch { ... })' },
    { re: /\bfor\s+await\s*\(/, msg: 'uses ES2018 for-await-of' },
    { re: /\basync\s+function\s*\*/, msg: 'uses ES2018 async generator function' },
    { re: /\b\d+_\d+/, msg: 'uses ES2021 numeric separator' },
    { re: /\b0[xX][0-9a-fA-F]+n\b|\b\d+n\b/, msg: 'uses ES2020 BigInt literal' },
    { re: /\.finally\s*\(/, msg: 'uses Node 10+ Promise.prototype.finally()' },
    { re: /\bObject\.fromEntries\b/, msg: 'uses Node 12+ Object.fromEntries()' },
    { re: /\.(?:flat|flatMap)\s*\(/, msg: 'uses Node 11+ Array.prototype.flat/flatMap()' },
    { re: /\bmkdirSync\s*\([^;\n]*recursive/, msg: 'uses Node 10.12+ fs.mkdirSync(..., { recursive: true })' },
    { re: /\bfs\.(?:rmSync|promises)\b/, msg: 'uses Node 10+/14+ fs.rmSync / fs.promises' },
    { re: /\bglobalThis\b/, msg: 'uses Node 12+ globalThis' },
    { re: /\.replaceAll\s*\(/, msg: 'uses Node 15+ String.prototype.replaceAll()' },
    { re: /\bPromise\.allSettled\b/, msg: 'uses Node 12.9+ Promise.allSettled()' },
];

const REGEX_CHECKS = [
    { re: /\\[pP]\{/, msg: 'uses Node 10+ RegExp Unicode property escape (\\p{...})' },
    { re: /\(\?<(?![=!])[A-Za-z_$]/, msg: 'uses Node 10+ RegExp named capture group' },
    { re: /\(\?<[=!]/, msg: 'uses Node 8.10+ RegExp lookbehind assertion' },
];

function lineNumberAt(text, index) {
    let line = 1;
    for (let i = 0; i < index; i++) {
        if (text[i] === '\n') line++;
    }
    return line;
}

/**
 * Validate a single JavaScript source string against Node 8.16.2 / ES2017 rules.
 * Returns an array of error strings (empty if valid).
 */
function checkSource(src, filename) {
    const label = filename || '<input>';
    const errors = [];

    // Strip shebang if present before vm.Script
    const cleaned = src.startsWith('#!') ? '//' + src.slice(2) : src;
    try {
        new vm.Script(cleaned, { filename: label });
    } catch (err) {
        errors.push(`${label}: JS syntax error: ${err.message}`);
        return errors;
    }

    const { code, regexes } = stripForSyntaxScan(cleaned);
    for (let i = 0; i < CODE_CHECKS.length; i++) {
        const chk = CODE_CHECKS[i];
        const m = chk.re.exec(code);
        if (m) {
            const line = lineNumberAt(code, m.index);
            errors.push(`${label}:${line}: ${chk.msg}`);
        }
    }
    for (let r = 0; r < regexes.length; r++) {
        const rx = regexes[r];
        for (let i = 0; i < REGEX_CHECKS.length; i++) {
            const chk = REGEX_CHECKS[i];
            if (chk.re.test(rx.body)) {
                const line = lineNumberAt(cleaned, rx.index);
                errors.push(`${label}:${line}: ${chk.msg}`);
            }
        }
    }
    return errors;
}

function checkFiles(fileList) {
    const allErrors = [];
    for (let i = 0; i < fileList.length; i++) {
        const fp = fileList[i];
        const src = fs.readFileSync(fp, 'utf8');
        const errs = checkSource(src, fp);
        for (let j = 0; j < errs.length; j++) allErrors.push(errs[j]);
    }
    return allErrors;
}

module.exports = { stripForSyntaxScan, checkSource, checkFiles };

if (require.main === module) {
    const files = process.argv.slice(2);
    if (files.length === 0) {
        console.error('Usage: node check_es2017.js <file.js> [...]');
        process.exit(2);
    }
    const errs = checkFiles(files);
    if (errs.length > 0) {
        for (let i = 0; i < errs.length; i++) console.error(errs[i]);
        process.exit(1);
    }
    console.log(`ES2017 check passed (${files.length} file(s))`);
}
