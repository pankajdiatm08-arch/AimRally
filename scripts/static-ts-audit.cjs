#!/usr/bin/env node
/** Dependency-free TypeScript syntax and local-import audit using a globally installed TypeScript. */
const fs = require("fs");
const path = require("path");
const ts = require("typescript");

const root = process.cwd();
const src = path.join(root, "src");
const extensions = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json"];

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (["node_modules", ".next", ".git"].includes(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

function resolves(base) {
  if (extensions.some((extension) => fs.existsSync(base + extension))) return true;
  if (fs.existsSync(base) && fs.statSync(base).isFile()) return true;
  if (fs.existsSync(base) && fs.statSync(base).isDirectory()) {
    return extensions.some((extension) => fs.existsSync(path.join(base, `index${extension}`)));
  }
  return false;
}

const files = walk(src);
const parseFailures = [];
const missingImports = [];
let importCount = 0;

for (const file of files) {
  const text = fs.readFileSync(file, "utf8");
  const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  for (const diagnostic of source.parseDiagnostics) {
    const position = diagnostic.start == null ? { line: 0, character: 0 }
      : source.getLineAndCharacterOfPosition(diagnostic.start);
    parseFailures.push(`${path.relative(root, file)}:${position.line + 1}:${position.character + 1} ${ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")}`);
  }
  function inspect(node) {
    let specifier = null;
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      specifier = node.moduleSpecifier.text;
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword
      && node.arguments.length === 1 && ts.isStringLiteral(node.arguments[0])) {
      specifier = node.arguments[0].text;
    }
    if (specifier && (specifier.startsWith(".") || specifier.startsWith("@/"))) {
      importCount += 1;
      const base = specifier.startsWith("@/")
        ? path.join(src, specifier.slice(2))
        : path.resolve(path.dirname(file), specifier);
      if (!resolves(base)) missingImports.push(`${path.relative(root, file)} -> ${specifier}`);
    }
    ts.forEachChild(node, inspect);
  }
  inspect(source);
}

console.log(JSON.stringify({
  typescriptVersion: ts.version,
  files: files.length,
  localImportsChecked: importCount,
  parseDiagnostics: parseFailures.length,
  missingLocalImports: missingImports.length,
}, null, 2));
if (parseFailures.length) console.error(parseFailures.join("\n"));
if (missingImports.length) console.error(missingImports.join("\n"));
if (parseFailures.length || missingImports.length) process.exit(1);
