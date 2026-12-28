export type TokenType =
  | "NUMBER"
  | "STRING"
  | "COLOR"
  | "IDENT"
  | "KEYWORD"
  | "OP"
  | "NEWLINE"
  | "INDENT"
  | "DEDENT"
  | "EOF";

export interface Token {
  type: TokenType;
  value: string;
  line: number;
  col: number;
}

export class PineSyntaxError extends Error {
  line: number;
  col: number;

  constructor(message: string, line: number, col: number) {
    super(message);
    this.name = "PineSyntaxError";
    this.line = line;
    this.col = col;
  }
}

export const PINE_KEYWORDS = new Set([
  "if",
  "else",
  "for",
  "to",
  "by",
  "while",
  "switch",
  "var",
  "varip",
  "true",
  "false",
  "na",
  "and",
  "or",
  "not",
  "int",
  "float",
  "bool",
  "string",
  "color",
  "series",
  "simple",
  "const",
  "input",
  "break",
  "continue",
  "export",
  "import",
  "type",
]);

const CONTINUATION_OPS = new Set([
  "+",
  "-",
  "*",
  "/",
  "%",
  "?",
  ":",
  ",",
  "=",
  ":=",
  "+=",
  "-=",
  "*=",
  "/=",
  "==",
  "!=",
  "<",
  ">",
  "<=",
  ">=",
  "and",
  "or",
  "not",
]);

const MULTI_CHAR_OPS = [":=", "=>", "+=", "-=", "*=", "/=", "==", "!=", "<=", ">="];
const SINGLE_CHAR_OPS = new Set(["+", "-", "*", "/", "%", "<", ">", "?", ":", "=", ".", ",", "(", ")", "[", "]"]);

function isDigit(ch: string): boolean {
  return ch >= "0" && ch <= "9";
}

function isIdentStart(ch: string): boolean {
  return (ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || ch === "_";
}

function isIdentPart(ch: string): boolean {
  return isIdentStart(ch) || isDigit(ch);
}

function isHexDigit(ch: string): boolean {
  return isDigit(ch) || (ch >= "a" && ch <= "f") || (ch >= "A" && ch <= "F");
}

export interface LexResult {
  tokens: Token[];
  version: number;
}

export function tokenize(source: string): LexResult {
  const tokens: Token[] = [];
  const indentStack: number[] = [0];
  let version = 5;
  let parenDepth = 0;

  const normalized = source.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = normalized.split("\n");

  const lastSignificant = (): Token | undefined => {
    for (let i = tokens.length - 1; i >= 0; i--) {
      if (tokens[i].type !== "NEWLINE" && tokens[i].type !== "INDENT" && tokens[i].type !== "DEDENT") {
        return tokens[i];
      }
    }
    return undefined;
  };

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const lineNum = lineIdx + 1;
    const rawLine = lines[lineIdx];

    // Measure leading indentation (tab counts as 4 spaces)
    let col = 0;
    let indent = 0;
    while (col < rawLine.length) {
      const ch = rawLine[col];
      if (ch === " ") {
        indent += 1;
        col += 1;
      } else if (ch === "\t") {
        indent += 4;
        col += 1;
      } else {
        break;
      }
    }

    // Blank line or comment-only line
    if (col >= rawLine.length) continue;
    if (rawLine[col] === "/" && rawLine[col + 1] === "/") {
      const comment = rawLine.slice(col);
      const verMatch = comment.match(/^\/\/@version=(\d+)/);
      if (verMatch) version = Number(verMatch[1]);
      continue;
    }

    const prev = lastSignificant();
    const isContinued =
      parenDepth > 0 ||
      (prev !== undefined && (prev.type === "OP" || prev.type === "KEYWORD") && CONTINUATION_OPS.has(prev.value));

    if (!isContinued) {
      // Check if this line starts with `else` — handled normally via indent stack
      const currentIndent = indentStack[indentStack.length - 1];
      if (indent > currentIndent) {
        indentStack.push(indent);
        tokens.push({ type: "INDENT", value: "", line: lineNum, col: 1 });
      } else if (indent < currentIndent) {
        while (indentStack.length > 1 && indent < indentStack[indentStack.length - 1]) {
          indentStack.pop();
          tokens.push({ type: "DEDENT", value: "", line: lineNum, col: 1 });
        }
      }
    }

    while (col < rawLine.length) {
      const ch = rawLine[col];
      const tokenCol = col + 1;

      if (ch === " " || ch === "\t") {
        col++;
        continue;
      }

      // Line comment
      if (ch === "/" && rawLine[col + 1] === "/") {
        break;
      }

      // String literal
      if (ch === '"' || ch === "'") {
        const quote = ch;
        col++;
        let str = "";
        while (col < rawLine.length && rawLine[col] !== quote) {
          if (rawLine[col] === "\\" && col + 1 < rawLine.length) {
            const next = rawLine[col + 1];
            if (next === "n") str += "\n";
            else if (next === "t") str += "\t";
            else if (next === "r") str += "\r";
            else str += next;
            col += 2;
          } else {
            str += rawLine[col];
            col++;
          }
        }
        if (col >= rawLine.length) {
          throw new PineSyntaxError("Unterminated string literal", lineNum, tokenCol);
        }
        col++; // closing quote
        tokens.push({ type: "STRING", value: str, line: lineNum, col: tokenCol });
        continue;
      }

      // Hex color literal (#RRGGBB, #RRGGBBAA, #RGB)
      if (ch === "#") {
        const start = col;
        col++;
        while (col < rawLine.length && isHexDigit(rawLine[col])) col++;
        const hex = rawLine.slice(start, col);
        if (!/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(hex)) {
          throw new PineSyntaxError(`Invalid hex color literal '${hex}'`, lineNum, tokenCol);
        }
        tokens.push({ type: "COLOR", value: hex, line: lineNum, col: tokenCol });
        continue;
      }

      // Numeric literal
      if (isDigit(ch) || (ch === "." && col + 1 < rawLine.length && isDigit(rawLine[col + 1]))) {
        const start = col;
        let seenDot = false;
        while (col < rawLine.length && (isDigit(rawLine[col]) || (rawLine[col] === "." && !seenDot))) {
          if (rawLine[col] === ".") seenDot = true;
          col++;
        }
        if (col < rawLine.length && (rawLine[col] === "e" || rawLine[col] === "E")) {
          col++;
          if (col < rawLine.length && (rawLine[col] === "+" || rawLine[col] === "-")) col++;
          while (col < rawLine.length && isDigit(rawLine[col])) col++;
        }
        tokens.push({ type: "NUMBER", value: rawLine.slice(start, col), line: lineNum, col: tokenCol });
        continue;
      }

      // Identifier or keyword
      if (isIdentStart(ch)) {
        const start = col;
        col++;
        while (col < rawLine.length && isIdentPart(rawLine[col])) col++;
        const word = rawLine.slice(start, col);
        if (PINE_KEYWORDS.has(word)) {
          tokens.push({ type: "KEYWORD", value: word, line: lineNum, col: tokenCol });
        } else {
          tokens.push({ type: "IDENT", value: word, line: lineNum, col: tokenCol });
        }
        continue;
      }

      // Multi-char operator
      const twoChar = rawLine.slice(col, col + 2);
      if (MULTI_CHAR_OPS.includes(twoChar)) {
        tokens.push({ type: "OP", value: twoChar, line: lineNum, col: tokenCol });
        col += 2;
        continue;
      }

      // Single-char operator / delimiter
      if (SINGLE_CHAR_OPS.has(ch)) {
        if (ch === "(" || ch === "[") parenDepth++;
        else if (ch === ")" || ch === "]") parenDepth = Math.max(0, parenDepth - 1);
        tokens.push({ type: "OP", value: ch, line: lineNum, col: tokenCol });
        col++;
        continue;
      }

      throw new PineSyntaxError(`Unexpected character '${ch}'`, lineNum, tokenCol);
    }

    if (parenDepth === 0) {
      const last = tokens[tokens.length - 1];
      if (last && last.type !== "NEWLINE" && last.type !== "INDENT" && last.type !== "DEDENT") {
        tokens.push({ type: "NEWLINE", value: "\n", line: lineNum, col: rawLine.length + 1 });
      }
    }
  }

  // Close remaining indents
  while (indentStack.length > 1) {
    indentStack.pop();
    tokens.push({ type: "DEDENT", value: "", line: lines.length, col: 1 });
  }

  tokens.push({ type: "EOF", value: "", line: lines.length, col: 1 });
  return { tokens, version };
}
