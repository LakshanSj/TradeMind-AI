import { PineSyntaxError, type Token } from "./lexer.ts";

export interface AstBase {
  nodeId: number;
  line: number;
  col: number;
}

export type Expr =
  | NumberLiteral
  | StringLiteral
  | BoolLiteral
  | ColorLiteral
  | NaLiteral
  | IdentifierExpr
  | MemberExpr
  | IndexExpr
  | UnaryExpr
  | BinaryExpr
  | TernaryExpr
  | CallExpr
  | TupleExpr
  | IfExpr
  | SwitchExpr;

export interface NumberLiteral extends AstBase {
  kind: "Number";
  value: number;
}
export interface StringLiteral extends AstBase {
  kind: "String";
  value: string;
}
export interface BoolLiteral extends AstBase {
  kind: "Bool";
  value: boolean;
}
export interface ColorLiteral extends AstBase {
  kind: "Color";
  value: string;
}
export interface NaLiteral extends AstBase {
  kind: "Na";
}
export interface IdentifierExpr extends AstBase {
  kind: "Ident";
  name: string;
}
export interface MemberExpr extends AstBase {
  kind: "Member";
  object: Expr;
  property: string;
}
export interface IndexExpr extends AstBase {
  kind: "Index";
  object: Expr;
  index: Expr;
}
export interface UnaryExpr extends AstBase {
  kind: "Unary";
  op: "+" | "-" | "not";
  operand: Expr;
}
export interface BinaryExpr extends AstBase {
  kind: "Binary";
  op: string;
  left: Expr;
  right: Expr;
}
export interface TernaryExpr extends AstBase {
  kind: "Ternary";
  condition: Expr;
  consequent: Expr;
  alternate: Expr;
}
export interface CallArg {
  name?: string;
  value: Expr;
}
export interface CallExpr extends AstBase {
  kind: "Call";
  callee: Expr;
  args: CallArg[];
}
export interface TupleExpr extends AstBase {
  kind: "Tuple";
  elements: Expr[];
}
export interface IfBranch {
  condition: Expr | null; // null for else
  body: Stmt[];
}
export interface IfExpr extends AstBase {
  kind: "IfExpr";
  branches: IfBranch[];
}
export interface SwitchCase {
  match: Expr | null; // null for default (`=> ...`)
  body: Stmt[];
}
export interface SwitchExpr extends AstBase {
  kind: "SwitchExpr";
  subject: Expr | null;
  cases: SwitchCase[];
}

export type Stmt =
  | VarDeclStmt
  | TupleDeclStmt
  | AssignStmt
  | MemberAssignStmt
  | TypeDefStmt
  | FuncDefStmt
  | ForStmt
  | WhileStmt
  | BreakStmt
  | ContinueStmt
  | ExprStmt;

export interface TypeFieldDef {
  name: string;
  defaultValue?: Expr;
}
export interface TypeDefStmt extends AstBase {
  kind: "TypeDef";
  name: string;
  fields: TypeFieldDef[];
}
export interface MemberAssignStmt extends AstBase {
  kind: "MemberAssign";
  object: Expr;
  property: string;
  op: ":=" | "+=" | "-=" | "*=" | "/=";
  value: Expr;
}

export interface VarDeclStmt extends AstBase {
  kind: "VarDecl";
  name: string;
  persistent: boolean;
  value: Expr;
}
export interface TupleDeclStmt extends AstBase {
  kind: "TupleDecl";
  names: string[];
  value: Expr;
}
export interface AssignStmt extends AstBase {
  kind: "Assign";
  name: string;
  op: ":=" | "+=" | "-=" | "*=" | "/=";
  value: Expr;
}
export interface FuncParam {
  name: string;
  defaultValue?: Expr;
}
export interface FuncDefStmt extends AstBase {
  kind: "FuncDef";
  name: string;
  params: FuncParam[];
  body: Stmt[];
}
export interface ForStmt extends AstBase {
  kind: "For";
  varName: string;
  start: Expr;
  end: Expr;
  step: Expr | null;
  body: Stmt[];
}
export interface WhileStmt extends AstBase {
  kind: "While";
  condition: Expr;
  body: Stmt[];
}
export interface BreakStmt extends AstBase {
  kind: "Break";
}
export interface ContinueStmt extends AstBase {
  kind: "Continue";
}
export interface ExprStmt extends AstBase {
  kind: "ExprStmt";
  expr: Expr;
}

export interface Program {
  body: Stmt[];
}

const TYPE_QUALIFIERS = new Set(["series", "simple", "const", "input"]);
const TYPE_NAMES = new Set(["int", "float", "bool", "string", "color"]);
const OBJECT_TYPE_NAMES = new Set(["line", "label", "box", "table", "linefill", "polyline"]);
const ASSIGN_OPS = new Set([":=", "+=", "-=", "*=", "/="]);

export class PineParser {
  private tokens: Token[];
  private pos = 0;
  private nextId = 1;

  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }

  private id(): number {
    return this.nextId++;
  }

  private peek(offset = 0): Token {
    const idx = this.pos + offset;
    return this.tokens[idx] ?? this.tokens[this.tokens.length - 1];
  }

  private advance(): Token {
    const tok = this.peek();
    if (this.pos < this.tokens.length - 1) this.pos++;
    return tok;
  }

  private match(type: Token["type"], value?: string): boolean {
    const tok = this.peek();
    if (tok.type !== type) return false;
    if (value !== undefined && tok.value !== value) return false;
    this.advance();
    return true;
  }

  private expect(type: Token["type"], value?: string, msg?: string): Token {
    const tok = this.peek();
    if (tok.type === type && (value === undefined || tok.value === value)) {
      return this.advance();
    }
    throw new PineSyntaxError(
      msg ?? `Expected ${value ?? type}, got '${tok.value || tok.type}'`,
      tok.line,
      tok.col
    );
  }

  private skipNewlines(): void {
    while (this.peek().type === "NEWLINE") this.advance();
  }

  parse(): Program {
    const body: Stmt[] = [];
    this.skipNewlines();
    while (this.peek().type !== "EOF") {
      if (this.peek().type === "DEDENT") {
        this.advance();
        continue;
      }
      body.push(this.parseStmt());
      this.skipNewlines();
    }
    return { body };
  }

  private parseBlockOrSingle(): Stmt[] {
    this.skipNewlines();
    if (this.match("INDENT")) {
      const stmts: Stmt[] = [];
      this.skipNewlines();
      while (this.peek().type !== "DEDENT" && this.peek().type !== "EOF") {
        stmts.push(this.parseStmt());
        this.skipNewlines();
      }
      this.match("DEDENT");
      return stmts;
    }
    return [this.parseStmt()];
  }

  private looksLikeFuncDef(): boolean {
    let i = 0;
    const t0 = this.peek(i);
    if (t0.type !== "IDENT" && t0.type !== "KEYWORD") return false;
    if (t0.type === "KEYWORD" && !TYPE_NAMES.has(t0.value)) return false;
    if (this.peek(i + 1).type !== "OP" || this.peek(i + 1).value !== "(") return false;
    i += 2;
    let depth = 1;
    while (i < this.tokens.length && depth > 0) {
      const tk = this.peek(i);
      if (tk.type === "OP" && tk.value === "(") depth++;
      else if (tk.type === "OP" && tk.value === ")") depth--;
      else if (tk.type === "EOF") return false;
      i++;
    }
    return this.peek(i).type === "OP" && this.peek(i).value === "=>";
  }

  private isTypeStartToken(tok: Token): boolean {
    if (tok.type === "KEYWORD" && (TYPE_NAMES.has(tok.value) || TYPE_QUALIFIERS.has(tok.value))) {
      return true;
    }
    if (tok.type === "IDENT" && (OBJECT_TYPE_NAMES.has(tok.value) || tok.value === "array")) {
      return true;
    }
    return tok.type === "IDENT";
  }

  /** Attempts to consume a Pine type spec (e.g. `series float`, `int`, `array<SrZone>`, `line`, `SrZone`).
   *  Returns true only if a valid type spec was consumed and the next token is an IDENT (variable/param name).
   *  Restores cursor position otherwise. */
  private trySkipTypeAnnotation(): boolean {
    const saved = this.pos;
    if (this.peek().type === "KEYWORD" && TYPE_QUALIFIERS.has(this.peek().value)) {
      this.advance();
    }
    const t = this.peek();
    if (!this.isTypeStartToken(t)) {
      this.pos = saved;
      return false;
    }
    this.advance();
    // Optional generic argument: `array<float>`, `array<SrZone>`, `array<box>`
    if (this.peek().type === "OP" && this.peek().value === "<") {
      this.advance();
      const inner = this.peek();
      if (this.isTypeStartToken(inner)) {
        this.advance();
        if (this.peek().type === "OP" && this.peek().value === ">") {
          this.advance();
        } else {
          this.pos = saved;
          return false;
        }
      } else {
        this.pos = saved;
        return false;
      }
    }
    if (this.peek().type === "IDENT") {
      return true;
    }
    this.pos = saved;
    return false;
  }

  private parseTypeDef(): TypeDefStmt {
    const kw = this.expect("KEYWORD", "type");
    const nameTok = this.expect("IDENT", undefined, "Expected type name after 'type'");
    this.skipNewlines();
    const fields: TypeFieldDef[] = [];
    if (this.match("INDENT")) {
      this.skipNewlines();
      while (this.peek().type !== "DEDENT" && this.peek().type !== "EOF") {
        this.trySkipTypeAnnotation();
        const fTok = this.expect("IDENT", undefined, "Expected field name in type definition");
        let defaultValue: Expr | undefined;
        if (this.match("OP", "=")) {
          defaultValue = this.parseExpr();
        }
        fields.push({ name: fTok.value, defaultValue });
        this.skipNewlines();
      }
      this.match("DEDENT");
    }
    return {
      kind: "TypeDef",
      nodeId: this.id(),
      line: kw.line,
      col: kw.col,
      name: nameTok.value,
      fields,
    };
  }

  private parseFuncDef(): FuncDefStmt {
    const nameTok = this.advance();
    this.expect("OP", "(");
    const params: FuncParam[] = [];
    if (!(this.peek().type === "OP" && this.peek().value === ")")) {
      while (true) {
        // Optional type qualifier/type prefix on param (e.g. `float src`, `line ln`, `table t`, `array<float> a`)
        this.trySkipTypeAnnotation();
        const pTok = this.expect("IDENT", undefined, "Expected parameter name");
        let defaultValue: Expr | undefined;
        if (this.match("OP", "=")) {
          defaultValue = this.parseExpr();
        }
        params.push({ name: pTok.value, defaultValue });
        if (!this.match("OP", ",")) break;
      }
    }
    this.expect("OP", ")");
    this.expect("OP", "=>");

    let body: Stmt[];
    if (this.peek().type === "NEWLINE") {
      this.skipNewlines();
      if (this.match("INDENT")) {
        body = [];
        this.skipNewlines();
        while (this.peek().type !== "DEDENT" && this.peek().type !== "EOF") {
          body.push(this.parseStmt());
          this.skipNewlines();
        }
        this.match("DEDENT");
      } else {
        body = [];
      }
    } else {
      body = [this.parseStmt()];
    }

    return {
      kind: "FuncDef",
      nodeId: this.id(),
      line: nameTok.line,
      col: nameTok.col,
      name: nameTok.value,
      params,
      body,
    };
  }

  private parseStmt(): Stmt {
    const tok = this.peek();

    if (tok.type === "KEYWORD" && tok.value === "break") {
      this.advance();
      return { kind: "Break", nodeId: this.id(), line: tok.line, col: tok.col };
    }
    if (tok.type === "KEYWORD" && tok.value === "continue") {
      this.advance();
      return { kind: "Continue", nodeId: this.id(), line: tok.line, col: tok.col };
    }

    // Skip export/import stubs cleanly to next line
    if (tok.type === "KEYWORD" && (tok.value === "export" || tok.value === "import")) {
      this.advance();
      return this.parseStmt();
    }

    if (tok.type === "KEYWORD" && tok.value === "type") {
      return this.parseTypeDef();
    }

    if (tok.type === "KEYWORD" && tok.value === "for") {
      return this.parseForStmt();
    }
    if (tok.type === "KEYWORD" && tok.value === "while") {
      return this.parseWhileStmt();
    }

    if (this.looksLikeFuncDef()) {
      return this.parseFuncDef();
    }

    // Tuple destructuring: [a, b, c] = expr
    if (tok.type === "OP" && tok.value === "[") {
      let i = 1;
      const names: string[] = [];
      let valid = true;
      while (true) {
        const nt = this.peek(i);
        if (nt.type === "IDENT" || (nt.type === "KEYWORD" && nt.value === "na")) {
          names.push(nt.value);
          i++;
        } else {
          valid = false;
          break;
        }
        const sep = this.peek(i);
        if (sep.type === "OP" && sep.value === ",") {
          i++;
          continue;
        }
        if (sep.type === "OP" && sep.value === "]") {
          i++;
          break;
        }
        valid = false;
        break;
      }
      if (valid && this.peek(i).type === "OP" && this.peek(i).value === "=") {
        this.pos += i + 1;
        const value = this.parseExpr();
        return {
          kind: "TupleDecl",
          nodeId: this.id(),
          line: tok.line,
          col: tok.col,
          names,
          value,
        };
      }
    }

    // Variable declaration with var/varip or explicit type annotation (including UDTs, `array<T>`, `box`, `line`, `label`, `table`)
    if (
      tok.type === "KEYWORD" ||
      tok.type === "IDENT"
    ) {
      const savedPos = this.pos;
      let persistent = false;
      if (this.peek().type === "KEYWORD" && (this.peek().value === "var" || this.peek().value === "varip")) {
        persistent = true;
        this.advance();
      }
      const hasType = this.trySkipTypeAnnotation();
      if (
        (persistent || hasType) &&
        this.peek().type === "IDENT" &&
        this.peek(1).type === "OP" &&
        this.peek(1).value === "="
      ) {
        const nameTok = this.advance();
        this.advance(); // '='
        const value = this.parseExpr();
        return {
          kind: "VarDecl",
          nodeId: this.id(),
          line: tok.line,
          col: tok.col,
          name: nameTok.value,
          persistent,
          value,
        };
      }
      this.pos = savedPos;
    }

    // Member field reassignment: `z.broken := true`, `z.touches += 1`
    if (
      tok.type === "IDENT" &&
      this.peek(1).type === "OP" &&
      this.peek(1).value === "." &&
      (this.peek(2).type === "IDENT" || this.peek(2).type === "KEYWORD") &&
      this.peek(3).type === "OP" &&
      ASSIGN_OPS.has(this.peek(3).value)
    ) {
      const objTok = this.advance();
      this.advance(); // '.'
      const propTok = this.advance();
      const opTok = this.advance();
      const value = this.parseExpr();
      return {
        kind: "MemberAssign",
        nodeId: this.id(),
        line: objTok.line,
        col: objTok.col,
        object: { kind: "Ident", nodeId: this.id(), line: objTok.line, col: objTok.col, name: objTok.value },
        property: propTok.value,
        op: opTok.value as MemberAssignStmt["op"],
        value,
      };
    }

    // Simple declaration `x = expr` or reassignment `x := expr` / `x += expr`
    if (tok.type === "IDENT" && this.peek(1).type === "OP") {
      const nextOp = this.peek(1).value;
      if (nextOp === "=") {
        const nameTok = this.advance();
        this.advance();
        const value = this.parseExpr();
        return {
          kind: "VarDecl",
          nodeId: this.id(),
          line: nameTok.line,
          col: nameTok.col,
          name: nameTok.value,
          persistent: false,
          value,
        };
      }
      if (ASSIGN_OPS.has(nextOp)) {
        const nameTok = this.advance();
        const opTok = this.advance();
        const value = this.parseExpr();
        return {
          kind: "Assign",
          nodeId: this.id(),
          line: nameTok.line,
          col: nameTok.col,
          name: nameTok.value,
          op: opTok.value as AssignStmt["op"],
          value,
        };
      }
    }

    const expr = this.parseExpr();
    return {
      kind: "ExprStmt",
      nodeId: this.id(),
      line: expr.line,
      col: expr.col,
      expr,
    };
  }

  private parseForStmt(): ForStmt {
    const kw = this.expect("KEYWORD", "for");
    const varTok = this.expect("IDENT", undefined, "Expected loop variable name after 'for'");
    this.expect("OP", "=", "Expected '=' in for loop");
    const start = this.parseExpr();
    this.expect("KEYWORD", "to", "Expected 'to' in for loop");
    const end = this.parseExpr();
    let step: Expr | null = null;
    if (this.match("KEYWORD", "by")) {
      step = this.parseExpr();
    }
    const body = this.parseBlockOrSingle();
    return {
      kind: "For",
      nodeId: this.id(),
      line: kw.line,
      col: kw.col,
      varName: varTok.value,
      start,
      end,
      step,
      body,
    };
  }

  private parseWhileStmt(): WhileStmt {
    const kw = this.expect("KEYWORD", "while");
    const condition = this.parseExpr();
    const body = this.parseBlockOrSingle();
    return {
      kind: "While",
      nodeId: this.id(),
      line: kw.line,
      col: kw.col,
      condition,
      body,
    };
  }

  private parseExpr(): Expr {
    const tok = this.peek();
    if (tok.type === "KEYWORD" && tok.value === "if") {
      return this.parseIfExpr();
    }
    if (tok.type === "KEYWORD" && tok.value === "switch") {
      return this.parseSwitchExpr();
    }
    return this.parseTernary();
  }

  private parseIfExpr(): IfExpr {
    const kw = this.expect("KEYWORD", "if");
    const branches: IfBranch[] = [];
    const cond = this.parseExpr();
    const body = this.parseBlockOrSingle();
    branches.push({ condition: cond, body });

    while (true) {
      this.skipNewlines();
      if (this.peek().type === "KEYWORD" && this.peek().value === "else") {
        this.advance();
        if (this.peek().type === "KEYWORD" && this.peek().value === "if") {
          this.advance();
          const elseCond = this.parseExpr();
          const elseBody = this.parseBlockOrSingle();
          branches.push({ condition: elseCond, body: elseBody });
        } else {
          const elseBody = this.parseBlockOrSingle();
          branches.push({ condition: null, body: elseBody });
          break;
        }
      } else {
        break;
      }
    }

    return {
      kind: "IfExpr",
      nodeId: this.id(),
      line: kw.line,
      col: kw.col,
      branches,
    };
  }

  private parseSwitchExpr(): SwitchExpr {
    const kw = this.expect("KEYWORD", "switch");
    let subject: Expr | null = null;
    if (this.peek().type !== "NEWLINE") {
      subject = this.parseTernary();
    }
    this.skipNewlines();
    const cases: SwitchCase[] = [];
    if (this.match("INDENT")) {
      this.skipNewlines();
      while (this.peek().type !== "DEDENT" && this.peek().type !== "EOF") {
        if (this.match("OP", "=>")) {
          const body = this.parseBlockOrSingle();
          cases.push({ match: null, body });
        } else {
          const matchExpr = this.parseTernary();
          this.expect("OP", "=>", "Expected '=>' in switch case");
          const body = this.parseBlockOrSingle();
          cases.push({ match: matchExpr, body });
        }
        this.skipNewlines();
      }
      this.match("DEDENT");
    }
    return {
      kind: "SwitchExpr",
      nodeId: this.id(),
      line: kw.line,
      col: kw.col,
      subject,
      cases,
    };
  }

  private parseTernary(): Expr {
    const expr = this.parseOr();
    if (this.match("OP", "?")) {
      const consequent = this.parseExpr();
      this.expect("OP", ":", "Expected ':' in ternary expression");
      const alternate = this.parseExpr();
      return {
        kind: "Ternary",
        nodeId: this.id(),
        line: expr.line,
        col: expr.col,
        condition: expr,
        consequent,
        alternate,
      };
    }
    return expr;
  }

  private parseOr(): Expr {
    let left = this.parseAnd();
    while (this.match("KEYWORD", "or")) {
      const right = this.parseAnd();
      left = { kind: "Binary", nodeId: this.id(), line: left.line, col: left.col, op: "or", left, right };
    }
    return left;
  }

  private parseAnd(): Expr {
    let left = this.parseNot();
    while (this.match("KEYWORD", "and")) {
      const right = this.parseNot();
      left = { kind: "Binary", nodeId: this.id(), line: left.line, col: left.col, op: "and", left, right };
    }
    return left;
  }

  private parseNot(): Expr {
    const tok = this.peek();
    if (this.match("KEYWORD", "not")) {
      return {
        kind: "Unary",
        nodeId: this.id(),
        line: tok.line,
        col: tok.col,
        op: "not",
        operand: this.parseNot(),
      };
    }
    return this.parseComparison();
  }

  private parseComparison(): Expr {
    let left = this.parseAdditive();
    while (
      this.peek().type === "OP" &&
      (this.peek().value === "==" ||
        this.peek().value === "!=" ||
        this.peek().value === "<" ||
        this.peek().value === "<=" ||
        this.peek().value === ">" ||
        this.peek().value === ">=")
    ) {
      const op = this.advance().value;
      const right = this.parseAdditive();
      left = { kind: "Binary", nodeId: this.id(), line: left.line, col: left.col, op, left, right };
    }
    return left;
  }

  private parseAdditive(): Expr {
    let left = this.parseMultiplicative();
    while (this.peek().type === "OP" && (this.peek().value === "+" || this.peek().value === "-")) {
      const op = this.advance().value;
      const right = this.parseMultiplicative();
      left = { kind: "Binary", nodeId: this.id(), line: left.line, col: left.col, op, left, right };
    }
    return left;
  }

  private parseMultiplicative(): Expr {
    let left = this.parseUnary();
    while (
      this.peek().type === "OP" &&
      (this.peek().value === "*" || this.peek().value === "/" || this.peek().value === "%")
    ) {
      const op = this.advance().value;
      const right = this.parseUnary();
      left = { kind: "Binary", nodeId: this.id(), line: left.line, col: left.col, op, left, right };
    }
    return left;
  }

  private parseUnary(): Expr {
    const tok = this.peek();
    if (tok.type === "OP" && (tok.value === "-" || tok.value === "+")) {
      this.advance();
      return {
        kind: "Unary",
        nodeId: this.id(),
        line: tok.line,
        col: tok.col,
        op: tok.value as "-" | "+",
        operand: this.parseUnary(),
      };
    }
    return this.parsePostfix();
  }

  private parsePostfix(): Expr {
    let expr = this.parsePrimary();
    while (true) {
      const tok = this.peek();
      if (tok.type === "OP" && tok.value === ".") {
        this.advance();
        const prop = this.peek();
        if (prop.type === "IDENT" || prop.type === "KEYWORD") {
          this.advance();
          expr = {
            kind: "Member",
            nodeId: this.id(),
            line: expr.line,
            col: expr.col,
            object: expr,
            property: prop.value,
          };
        } else {
          throw new PineSyntaxError("Expected property name after '.'", prop.line, prop.col);
        }
      } else if (
        tok.type === "OP" &&
        tok.value === "<" &&
        (expr.kind === "Member" || expr.kind === "Ident") &&
        this.isTypeStartToken(this.peek(1)) &&
        this.peek(2).type === "OP" &&
        this.peek(2).value === ">" &&
        this.peek(3).type === "OP" &&
        this.peek(3).value === "("
      ) {
        // Generic call syntax: e.g. `array.new<SrZone>()`, `array.new<box>()`
        this.advance(); // '<'
        this.advance(); // TypeName
        this.advance(); // '>'
        continue;
      } else if (tok.type === "OP" && tok.value === "(") {
        this.advance();
        const args: CallArg[] = [];
        if (!(this.peek().type === "OP" && this.peek().value === ")")) {
          while (true) {
            if (
              (this.peek().type === "IDENT" || this.peek().type === "KEYWORD") &&
              this.peek(1).type === "OP" &&
              this.peek(1).value === "="
            ) {
              const nameTok = this.advance();
              this.advance(); // '='
              args.push({ name: nameTok.value, value: this.parseExpr() });
            } else {
              args.push({ value: this.parseExpr() });
            }
            if (!this.match("OP", ",")) break;
            if (this.peek().type === "OP" && this.peek().value === ")") break;
          }
        }
        this.expect("OP", ")", "Expected ')' after function arguments");
        expr = {
          kind: "Call",
          nodeId: this.id(),
          line: expr.line,
          col: expr.col,
          callee: expr,
          args,
        };
      } else if (tok.type === "OP" && tok.value === "[") {
        this.advance();
        const index = this.parseExpr();
        this.expect("OP", "]", "Expected ']' after history index");
        expr = {
          kind: "Index",
          nodeId: this.id(),
          line: expr.line,
          col: expr.col,
          object: expr,
          index,
        };
      } else {
        break;
      }
    }
    return expr;
  }

  private parsePrimary(): Expr {
    const tok = this.peek();

    if (tok.type === "NUMBER") {
      this.advance();
      return { kind: "Number", nodeId: this.id(), line: tok.line, col: tok.col, value: Number(tok.value) };
    }
    if (tok.type === "STRING") {
      this.advance();
      return { kind: "String", nodeId: this.id(), line: tok.line, col: tok.col, value: tok.value };
    }
    if (tok.type === "COLOR") {
      this.advance();
      return { kind: "Color", nodeId: this.id(), line: tok.line, col: tok.col, value: tok.value };
    }
    if (tok.type === "KEYWORD") {
      if (tok.value === "true") {
        this.advance();
        return { kind: "Bool", nodeId: this.id(), line: tok.line, col: tok.col, value: true };
      }
      if (tok.value === "false") {
        this.advance();
        return { kind: "Bool", nodeId: this.id(), line: tok.line, col: tok.col, value: false };
      }
      if (tok.value === "na") {
        this.advance();
        return { kind: "Na", nodeId: this.id(), line: tok.line, col: tok.col };
      }
      // Keywords usable as namespace/type-cast identifiers (`input`, `color`, `string`, `int`, `float`, `bool`)
      if (tok.value === "input" || TYPE_NAMES.has(tok.value)) {
        this.advance();
        return { kind: "Ident", nodeId: this.id(), line: tok.line, col: tok.col, name: tok.value };
      }
    }
    if (tok.type === "IDENT") {
      this.advance();
      return { kind: "Ident", nodeId: this.id(), line: tok.line, col: tok.col, name: tok.value };
    }
    if (tok.type === "OP" && tok.value === "(") {
      this.advance();
      const expr = this.parseExpr();
      this.expect("OP", ")", "Expected ')'");
      return expr;
    }
    if (tok.type === "OP" && tok.value === "[") {
      this.advance();
      const elements: Expr[] = [];
      if (!(this.peek().type === "OP" && this.peek().value === "]")) {
        while (true) {
          elements.push(this.parseExpr());
          if (!this.match("OP", ",")) break;
        }
      }
      this.expect("OP", "]", "Expected ']'");
      return { kind: "Tuple", nodeId: this.id(), line: tok.line, col: tok.col, elements };
    }

    throw new PineSyntaxError(
      `Unexpected token '${tok.value || tok.type}'`,
      tok.line,
      tok.col
    );
  }
}

export function parsePine(tokens: Token[]): Program {
  return new PineParser(tokens).parse();
}
