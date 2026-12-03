"""Deterministic SymPy + NumPy math engine, spoken-math parser, and slip diagnostician.

The local 4B LLM never has to guess arithmetic or decide mathematical correctness.
This module parses spoken or typed math steps, applies operations on both sides,
checks equivalence, diagnoses common mistakes, computes Linear Algebra & Calculus
truths, samples curves, and produces spoken-friendly phrasing.
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass, field
from typing import Any

import numpy as np
import sympy as sp
from sympy.parsing.sympy_parser import (
    convert_xor,
    implicit_multiplication_application,
    parse_expr,
    standard_transformations,
)

TRANSFORMS = standard_transformations + (
    implicit_multiplication_application,
    convert_xor,
)

X, Y, Z, T, LAM = sp.symbols("x y z t lambda")
SAFE_LOCALS: dict[str, Any] = {
    "x": X,
    "y": Y,
    "z": Z,
    "t": T,
    "lambda": LAM,
    "pi": sp.pi,
    "e": sp.E,
    "sqrt": sp.sqrt,
    "sin": sp.sin,
    "cos": sp.cos,
    "tan": sp.tan,
    "exp": sp.exp,
    "log": sp.log,
    "ln": sp.log,
    "abs": sp.Abs,
}

# ── Number words & spoken normalization ─────────────────────────────────────

_ONES = {
    "zero": 0, "oh": 0, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5,
    "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10, "eleven": 11,
    "twelve": 12, "thirteen": 13, "fourteen": 14, "fifteen": 15, "sixteen": 16,
    "seventeen": 17, "eighteen": 18, "nineteen": 19,
}
_TENS = {
    "twenty": 20, "thirty": 30, "forty": 40, "fifty": 50,
    "sixty": 60, "seventy": 70, "eighty": 80, "ninety": 90,
}
_NUM_WORDS_SPELLING = {
    0: "zero", 1: "one", 2: "two", 3: "three", 4: "four", 5: "five",
    6: "six", 7: "seven", 8: "eight", 9: "nine", 10: "ten",
    11: "eleven", 12: "twelve", 13: "thirteen", 14: "fourteen", 15: "fifteen",
    16: "sixteen", 17: "seventeen", 18: "eighteen", 19: "nineteen",
    20: "twenty", 30: "thirty", 40: "forty", 50: "fifty",
    60: "sixty", 70: "seventy", 80: "eighty", 90: "ninety",
}

_THINKING_PATTERNS = re.compile(
    r"^(?:um+|uh+|hmm+|hm+|err+|ah+|wait(?:\s+a\s+sec(?:ond)?)?|let\s+me\s+think|"
    r"hold\s+on|one\s+sec(?:ond)?|so+|okay\s+so|well)[\s.,!?…]*$",
    re.I,
)
_REPAIR_PATTERNS = re.compile(
    r"^(?:no(?:,?\s*wait)?|nope|undo|scratch\s+that|never\s*mind|"
    r"that(?:'s| is)\s+not\s+what\s+i\s+said|i\s+didn(?:'t| not)\s+say\s+that|"
    r"go\s+back|erase\s+that|remove\s+that)[\s.,!?]*$",
    re.I,
)
_HINT_PATTERNS = re.compile(
    r"\b(?:give\s+me\s+a\s+hint|need\s+a\s+hint|want\s+a\s+hint|^hint$|"
    r"i(?:'m| am)\s+stuck|i\s+don(?:'t| not)\s+know|help\s+me\s+out|"
    r"what\s+should\s+i\s+do|show\s+(?:me\s+)?(?:a|the\s+next)\s+step)\b",
    re.I,
)
_VISUAL_REQUEST_PATTERNS = re.compile(
    r"\b(?:show\s+(?:me\s+)?(?:on\s+a\s+|the\s+)?(?:graph|plot|grid|visual|diagram|transformation|picture)|"
    r"can\s+(?:i|we)\s+see\s+(?:it|that|this|the\s+graph|why\s+that\s+works)|"
    r"visualize|plot\s+(?:it|that|this|y\s*=|f\()|graph\s+(?:it|that|this)|"
    r"what\s+does\s+(?:that|it|this)\s+look\s+like)\b",
    re.I,
)


def _replace_spoken_numbers(text: str) -> str:
    """Convert English number phrases ('twenty five', 'three', 'one half') into digits."""
    s = text.lower()
    # Spoken fractions first
    s = re.sub(r"\bone\s+half\b|\ba\s+half\b", "1/2", s)
    s = re.sub(r"\bthree\s+halves\b", "3/2", s)
    s = re.sub(r"\bone\s+third\b|\ba\s+third\b", "1/3", s)
    s = re.sub(r"\btwo\s+thirds\b", "2/3", s)
    s = re.sub(r"\bone\s+(?:fourth|quarter)\b|\ba\s+quarter\b", "1/4", s)
    s = re.sub(r"\bthree\s+(?:fourths|quarters)\b", "3/4", s)

    # Compound tens + ones: "twenty five", "thirty-two"
    tens_alt = "|".join(_TENS.keys())
    ones_alt = "|".join(k for k in _ONES if 1 <= _ONES[k] <= 9)

    def _compound(m: re.Match[str]) -> str:
        return str(_TENS[m.group(1)] + _ONES[m.group(2)])

    s = re.sub(rf"\b({tens_alt})[\s-]+({ones_alt})\b", _compound, s)

    # Standalone tens & ones (skip "oh" unless adjacent to math words)
    all_words = {**_TENS, **{k: v for k, v in _ONES.items() if k != "oh"}}
    word_alt = "|".join(sorted(all_words.keys(), key=len, reverse=True))
    s = re.sub(rf"\b({word_alt})\b", lambda m: str(all_words[m.group(1)]), s)
    return s


def normalize_spoken_math(raw: str) -> str:
    """Turn spoken English math transcripts into clean parseable math strings."""
    s = raw.strip()
    if not s:
        return ""
    s = s.replace("−", "-").replace("–", "-").replace("×", "*").replace("·", "*").replace("÷", "/")
    s = _replace_spoken_numbers(s)

    # Common STT homophones next to digits or operators
    s = re.sub(r"(\d)\s*(?:ex|eggs|axe)\b", r"\1x", s, flags=re.I)
    s = re.sub(r"\b(?:ex|eggs)\s*(?=(?:plus|minus|equals|is|=|\+|-|\*|/))", "x ", s, flags=re.I)
    s = re.sub(r"(\d)\s+x\b", r"\1x", s, flags=re.I)
    s = re.sub(r"(\d)\s+y\b", r"\1y", s, flags=re.I)

    # Spoken math operators
    replacements = [
        (r"\bis\s+equal\s+to\b", " = "),
        (r"\bequals\b", " = "),
        (r"\bequal\s+to\b", " = "),
        (r"\bplus\b", " + "),
        (r"\bminus\b", " - "),
        (r"\bnegative\s+", "-"),
        (r"\btake\s+away\b", " - "),
        (r"\bmultiplied\s+by\b", " * "),
        (r"\btimes\b", " * "),
        (r"\bdivided\s+by\b", " / "),
        (r"\bover\b", " / "),
        (r"\bsquared\b", "^2"),
        (r"\bcubed\b", "^3"),
        (r"\bto\s+the\s+power\s+of\s+", "^"),
        (r"\bcomma\b", ", "),
        (r"\bsquare\s+root\s+of\s+(\d+|[a-z])", r"sqrt(\1)"),
        (r"\broot\s+(\d+)", r"sqrt(\1)"),
    ]
    for pattern, repl in replacements:
        s = re.sub(pattern, repl, s, flags=re.I)

    # Clean repeated spaces
    s = re.sub(r"\s+", " ", s).strip()
    return s


def number_to_words(n: int | float | sp.Expr) -> str:
    """Turn a small integer or SymPy rational into natural spoken English."""
    if isinstance(n, sp.Basic):
        n = sp.nsimplify(n, rational=True)
        if n.is_Integer:
            val = int(n)
        elif n.is_Rational:
            num, den = int(n.p), int(n.q)
            prefix = "negative " if num < 0 else ""
            num = abs(num)
            if num == 1 and den == 2:
                return f"{prefix}one half"
            if num == 1 and den == 3:
                return f"{prefix}one third"
            if num == 1 and den == 4:
                return f"{prefix}one quarter"
            return f"{prefix}{number_to_words(num)} over {number_to_words(den)}"
        else:
            fval = float(n.evalf())
            return f"{fval:.2f}".rstrip("0").rstrip(".")
    elif isinstance(n, float):
        if abs(n - round(n)) < 1e-9:
            val = int(round(n))
        else:
            return f"{n:.2f}".rstrip("0").rstrip(".")
    else:
        val = int(n)

    if val < 0:
        return f"negative {number_to_words(-val)}"
    if val in _NUM_WORDS_SPELLING:
        return _NUM_WORDS_SPELLING[val]
    if val < 100:
        tens = (val // 10) * 10
        ones = val % 10
        return f"{_NUM_WORDS_SPELLING[tens]} {_NUM_WORDS_SPELLING[ones]}"
    return str(val)


def expr_to_spoken(expr: sp.Expr) -> str:
    """Convert a SymPy expression into clean spoken words for Kokoro TTS."""
    expr = sp.simplify(expr)
    if expr.is_Number:
        return number_to_words(expr)
    if expr.is_Symbol:
        return str(expr)
    if expr.is_Add:
        terms = list(expr.as_ordered_terms())
        parts: list[str] = []
        for idx, term in enumerate(terms):
            coeff, _ = term.as_coeff_Mul()
            if idx == 0:
                parts.append(expr_to_spoken(term))
            elif coeff < 0:
                parts.append(f"minus {expr_to_spoken(-term)}")
            else:
                parts.append(f"plus {expr_to_spoken(term)}")
        return " ".join(parts)
    if expr.is_Mul:
        coeff, rest = expr.as_coeff_Mul()
        if coeff == -1:
            return f"negative {expr_to_spoken(rest)}"
        if coeff == 1:
            return expr_to_spoken(rest)
        if rest.is_Symbol:
            return f"{number_to_words(coeff)} {rest}"
        return f"{number_to_words(coeff)} times {expr_to_spoken(rest)}"
    if expr.is_Pow:
        base, exp = expr.as_base_exp()
        if exp == 2:
            return f"{expr_to_spoken(base)} squared"
        if exp == 3:
            return f"{expr_to_spoken(base)} cubed"
        if exp == sp.Rational(1, 2):
            return f"square root of {expr_to_spoken(base)}"
        return f"{expr_to_spoken(base)} to the power of {expr_to_spoken(exp)}"
    # Fallback safe cleanup
    text = str(expr)
    text = text.replace("**", " to the power of ").replace("*", " times ")
    text = text.replace("+", " plus ").replace("-", " minus ").replace("/", " over ")
    return re.sub(r"\s+", " ", text).strip()


def format_expr(expr: sp.Expr) -> str:
    """Format a SymPy expression cleanly for mathematical display."""
    s = str(expr)
    s = s.replace("**", "^")
    # Remove redundant * between number and variable or paren: 3*x -> 3x, 2*(x+3) -> 2(x+3)
    s = re.sub(r"(\d)\*([a-zA-Z(])", r"\1\2", s)
    s = re.sub(r"([a-zA-Z])\*([a-zA-Z(])", r"\1\2", s)
    s = s.replace(" - ", " − ")
    return s


def format_equation(lhs: sp.Expr, rhs: sp.Expr) -> str:
    return f"{format_expr(lhs)} = {format_expr(rhs)}"


def equation_to_spoken(lhs: sp.Expr, rhs: sp.Expr) -> str:
    return f"{expr_to_spoken(lhs)} equals {expr_to_spoken(rhs)}"


def parse_math_expr(text: str) -> sp.Expr | None:
    """Parse a single mathematical expression forgivingly via SymPy."""
    cleaned = text.strip().replace("−", "-").replace("–", "-").replace("×", "*").replace("·", "*")
    cleaned = re.sub(r"\s+", " ", cleaned)
    if not cleaned:
        return None
    # Strip trailing punctuation
    cleaned = cleaned.rstrip(".?!,;")
    try:
        expr = parse_expr(cleaned, local_dict=SAFE_LOCALS, transformations=TRANSFORMS, evaluate=True)
        if isinstance(expr, sp.Basic):
            return expr
    except Exception:
        return None
    return None


def parse_equation(text: str) -> tuple[sp.Expr, sp.Expr, sp.Symbol] | None:
    """Parse an equation string like '3x + 5 = 20' into (lhs, rhs, primary_var)."""
    cleaned = normalize_spoken_math(text)
    # Strip conversational prefixes like "help me solve", "solve", "so we get", "that gives"
    cleaned = re.sub(
        r"^(?:help\s+me\s+solve|can\s+(?:we|you)\s+solve|let(?:'s| us)\s+solve|"
        r"solve|i\s+have\s+to\s+solve|i\s+got|we\s+get|that\s+gives|so|then|"
        r"it\s+becomes|answer\s+is|try)\s+",
        "",
        cleaned,
        flags=re.I,
    ).strip()
    cleaned = cleaned.rstrip(".?!,;")
    if "=" not in cleaned:
        return None
    parts = cleaned.split("=")
    if len(parts) != 2:
        return None
    lhs_raw, rhs_raw = parts[0].strip(), parts[1].strip()
    if not lhs_raw or not rhs_raw:
        return None
    lhs = parse_math_expr(lhs_raw)
    rhs = parse_math_expr(rhs_raw)
    if lhs is None or rhs is None:
        return None
    syms = sorted(list((lhs.free_symbols | rhs.free_symbols)), key=lambda s: s.name)
    var = X if X in syms else (syms[0] if syms else X)
    return lhs, rhs, var


def _extract_raw_equation(text: str) -> tuple[sp.Expr, sp.Expr, sp.Symbol] | None:
    """Like parse_equation, but keeps un-expanded structure for bracket detection."""
    cleaned = normalize_spoken_math(text)
    cleaned = re.sub(
        r"^(?:help\s+me\s+solve|can\s+(?:we|you)\s+solve|let(?:'s| us)\s+solve|"
        r"solve|i\s+have\s+to\s+solve|i\s+got|we\s+get|that\s+gives|so|then)\s+",
        "",
        cleaned,
        flags=re.I,
    ).strip().rstrip(".?!,;")
    if "=" not in cleaned:
        return None
    parts = cleaned.split("=")
    if len(parts) != 2:
        return None
    try:
        lhs = parse_expr(parts[0].strip(), local_dict=SAFE_LOCALS, transformations=TRANSFORMS, evaluate=False)
        rhs = parse_expr(parts[1].strip(), local_dict=SAFE_LOCALS, transformations=TRANSFORMS, evaluate=False)
    except Exception:
        return parse_equation(text)
    syms = sorted(list((lhs.free_symbols | rhs.free_symbols)), key=lambda s: s.name)
    var = X if X in syms else (syms[0] if syms else X)
    return lhs, rhs, var


def equation_complexity(lhs: sp.Expr, rhs: sp.Expr, var: sp.Symbol = X) -> int:
    """Count how many algebraic steps remain before `var` is isolated."""
    score = 0
    lhs_exp = sp.expand(lhs)
    rhs_exp = sp.expand(rhs)
    # Check if raw has unexpanded brackets with var inside
    if lhs != lhs_exp or rhs != rhs_exp:
        score += 1

    lhs_poly = sp.Poly(lhs_exp, var) if var in lhs_exp.free_symbols else None
    rhs_poly = sp.Poly(rhs_exp, var) if var in rhs_exp.free_symbols else None

    if lhs_poly and rhs_poly:
        # Variable on both sides
        score += 2
    # Constant on the variable side
    if lhs_poly and lhs_poly.eval(0) != 0:
        score += 1
    if rhs_poly and rhs_poly.eval(0) != 0 and not lhs_poly:
        score += 1
    # Non-unit coefficient on variable
    if lhs_poly:
        lead = lhs_poly.LC()
        if lead != 1:
            score += 1
    elif rhs_poly:
        lead = rhs_poly.LC()
        if lead != 1:
            score += 1
    # Extra penalty if constant magnitude on variable side is huge (helps track unhelpful moves)
    return score


def is_equation_solved(lhs: sp.Expr, rhs: sp.Expr, var: sp.Symbol = X) -> bool:
    return (lhs == var and var not in rhs.free_symbols) or (rhs == var and var not in lhs.free_symbols)


def solve_linear_equation(lhs: sp.Expr, rhs: sp.Expr, var: sp.Symbol = X) -> list[sp.Expr]:
    try:
        return list(sp.solve(sp.Eq(lhs, rhs), var))
    except Exception:
        return []


def _format_operation_side(side: sp.Expr, op: str, arg: sp.Expr) -> str:
    s = format_expr(side)
    a = format_expr(arg)
    if op == "add":
        return f"{s} + {a}"
    if op == "subtract":
        return f"{s} − {a}"
    if op == "multiply":
        if side.is_Add:
            return f"({s}) · {a}"
        return f"{s} · {a}"
    if op == "divide":
        return f"({s}) / {a}" if side.is_Add else f"{s} / {a}"
    return s


def _find_changed_term(old_expr: sp.Expr, new_expr: sp.Expr, var: sp.Symbol = X) -> str:
    """Identify the term that changed or grew on the variable side so we can circle it."""
    old_e = sp.expand(old_expr)
    new_e = sp.expand(new_expr)
    old_const = old_e.subs(var, 0)
    new_const = new_e.subs(var, 0)
    if new_const != old_const and new_const != 0:
        if new_const > 0:
            return f"+ {format_expr(new_const)}"
        return f"− {format_expr(-new_const)}"
    return format_expr(new_e)


def apply_algebra_operation(
    current_eq_str: str,
    op: str,
    arg_str: str = "",
) -> dict[str, Any]:
    """Apply an operation ('add', 'subtract', 'multiply', 'divide', 'expand', 'simplify')
    to both sides of `current_eq_str`, returning exact SymPy result and verdict."""
    parsed = parse_equation(current_eq_str)
    if not parsed:
        return {"ok": False, "error": "Could not parse the current equation."}
    lhs, rhs, var = parsed
    raw_parsed = _extract_raw_equation(current_eq_str)

    if op in ("expand", "distribute"):
        new_lhs = sp.expand(lhs)
        new_rhs = sp.expand(rhs)
        changed = (raw_parsed and (str(raw_parsed[0]) != str(new_lhs) or str(raw_parsed[1]) != str(new_rhs))) or (
            new_lhs != lhs or new_rhs != rhs
        )
        result_str = format_equation(new_lhs, new_rhs)
        return {
            "ok": True,
            "verdict": "progress" if changed else "valid_no_progress",
            "operation_label": "Expand brackets",
            "both_sides": None,
            "result": result_str,
            "spoken_result": equation_to_spoken(new_lhs, new_rhs),
            "solved": is_equation_solved(new_lhs, new_rhs, var),
            "mark_term": None,
            "message": "Brackets expanded cleanly." if changed else "Nothing left to expand here.",
        }

    arg = parse_math_expr(arg_str) if arg_str else None
    if arg is None:
        return {"ok": False, "error": "Which number or term should we apply?"}
    if op == "divide" and arg == 0:
        return {
            "ok": True,
            "verdict": "wrong",
            "diagnosis": "divide_by_zero",
            "result": format_equation(lhs, rhs),
            "spoken_result": "we cannot divide by zero",
            "mark_term": None,
            "message": "Dividing by zero isn't allowed — try another number.",
        }

    both_lhs = _format_operation_side(lhs, op, arg)
    both_rhs = _format_operation_side(rhs, op, arg)
    both_sides_str = f"{both_lhs} = {both_rhs}"

    if op == "add":
        new_lhs, new_rhs = sp.simplify(lhs + arg), sp.simplify(rhs + arg)
        op_label = f"Add {format_expr(arg)} to both sides"
    elif op == "subtract":
        new_lhs, new_rhs = sp.simplify(lhs - arg), sp.simplify(rhs - arg)
        op_label = f"Subtract {format_expr(arg)} from both sides"
    elif op == "multiply":
        new_lhs, new_rhs = sp.expand(lhs * arg), sp.expand(rhs * arg)
        op_label = f"Multiply both sides by {format_expr(arg)}"
    elif op == "divide":
        new_lhs, new_rhs = sp.expand(lhs / arg), sp.expand(rhs / arg)
        op_label = f"Divide both sides by {format_expr(arg)}"
    else:
        return {"ok": False, "error": f"Unknown operation {op}"}

    result_str = format_equation(new_lhs, new_rhs)
    solved = is_equation_solved(new_lhs, new_rhs, var)

    old_comp = equation_complexity(lhs, rhs, var)
    new_comp = equation_complexity(new_lhs, new_rhs, var)
    # Also check if constant magnitude shrank toward 0 (e.g. 3x + 5 -> 3x + 2 is partial progress vs 3x + 10)
    old_c = abs(sp.expand(lhs).subs(var, 0))
    new_c = abs(sp.expand(new_lhs).subs(var, 0))

    if solved:
        verdict = "solved"
        mark_term = None
        message = f"Solved! {result_str}."
    elif new_comp < old_comp:
        verdict = "progress"
        mark_term = None
        message = f"Nice move — both sides stay balanced and {var} is closer to being alone."
    elif new_comp == old_comp and new_c < old_c:
        verdict = "progress"
        mark_term = None
        message = "Balanced move — that shrank the extra term."
    else:
        verdict = "valid_no_progress"
        mark_term = _find_changed_term(lhs, new_lhs, var)
        message = f"Both sides stayed balanced, giving {result_str}. Look at {mark_term} — did that get {var} any closer to alone?"

    return {
        "ok": True,
        "verdict": verdict,
        "operation_label": op_label,
        "both_sides": both_sides_str,
        "result": result_str,
        "spoken_result": equation_to_spoken(new_lhs, new_rhs),
        "solved": solved,
        "mark_term": mark_term,
        "message": message,
        "next_hint": next_algebra_hint(result_str),
    }


def diagnose_equation_slip(prev_eq_str: str, proposed_eq_str: str) -> dict[str, Any]:
    """Check if a proposed equation is equivalent to `prev_eq_str`; if wrong, run the 6 known wrong-rule checks."""
    prev_parsed = parse_equation(prev_eq_str)
    prop_parsed = parse_equation(proposed_eq_str)
    if not prev_parsed or not prop_parsed:
        return {"ok": False, "error": "Could not parse one of the equations."}

    p_lhs, p_rhs, var = prev_parsed
    n_lhs, n_rhs, _ = prop_parsed

    prev_sols = solve_linear_equation(p_lhs, p_rhs, var)
    prop_sols = solve_linear_equation(n_lhs, n_rhs, var)

    result_str = format_equation(n_lhs, n_rhs)
    solved = is_equation_solved(n_lhs, n_rhs, var)

    if prev_sols and prop_sols and prev_sols == prop_sols:
        old_comp = equation_complexity(p_lhs, p_rhs, var)
        new_comp = equation_complexity(n_lhs, n_rhs, var)
        if solved:
            return {
                "ok": True,
                "verdict": "solved",
                "result": result_str,
                "spoken_result": equation_to_spoken(n_lhs, n_rhs),
                "solved": True,
                "diagnosis": None,
                "mark_term": None,
                "message": f"Spot on! {result_str} satisfies the original equation.",
            }
        if new_comp < old_comp or sp.expand(p_lhs) != sp.expand(n_lhs):
            verdict = "progress" if new_comp < old_comp else "valid_no_progress"
            mark = None if verdict == "progress" else _find_changed_term(p_lhs, n_lhs, var)
            return {
                "ok": True,
                "verdict": verdict,
                "result": result_str,
                "spoken_result": equation_to_spoken(n_lhs, n_rhs),
                "solved": False,
                "diagnosis": None,
                "mark_term": mark,
                "message": "Good balanced step!" if verdict == "progress" else f"Equivalent equation, though look at {mark} — is {var} closer to alone?",
                "next_hint": next_algebra_hint(result_str),
            }

    # Not equivalent — run the 6 wrong rules from the design doc!
    p_lhs_e, p_rhs_e = sp.expand(p_lhs), sp.expand(p_rhs)
    n_lhs_e, n_rhs_e = sp.expand(n_lhs), sp.expand(n_rhs)
    p_const = p_lhs_e.subs(var, 0)
    p_var_part = sp.simplify(p_lhs_e - p_const)
    p_rhs_const = p_rhs_e.subs(var, 0)
    p_rhs_var = sp.simplify(p_rhs_e - p_rhs_const)

    # Rule 1: Moved a term across '=' without flipping its sign
    # e.g., 3x + 5 = 20 -> 3x = 25 (moved +5 to RHS as +5 instead of -5)
    if p_const != 0 and sp.simplify(n_lhs_e - p_var_part) == 0 and sp.simplify(n_rhs_e - (p_rhs_e + p_const)) == 0:
        return {
            "ok": True,
            "verdict": "wrong",
            "diagnosis": "moved_without_flipping_sign",
            "result": result_str,
            "spoken_result": equation_to_spoken(n_lhs, n_rhs),
            "solved": False,
            "mark_term": format_expr(n_rhs_e),
            "message": f"You isolated {format_expr(p_var_part)} on the left, which is the right goal! Check {format_expr(n_rhs_e)} on the right — what happens to the sign when you undo {format_expr(p_const)}?",
        }
    if p_rhs_var != 0 and sp.simplify(n_lhs_e - (p_lhs_e + p_rhs_var)) == 0 and sp.simplify(n_rhs_e - p_rhs_const) == 0:
        return {
            "ok": True,
            "verdict": "wrong",
            "diagnosis": "moved_without_flipping_sign",
            "result": result_str,
            "spoken_result": equation_to_spoken(n_lhs, n_rhs),
            "solved": False,
            "mark_term": format_expr(n_lhs_e),
            "message": f"Bringing the {var} terms together is the right idea! Check the sign when moving {format_expr(p_rhs_var)} across the equals sign.",
        }

    # Rule 2: Did the operation to one side only
    # e.g., 3x + 5 = 20 -> 3x = 20 OR 3x + 5 = 15
    if (sp.simplify(n_lhs_e - p_var_part) == 0 and sp.simplify(n_rhs_e - p_rhs_e) == 0) or (
        sp.simplify(n_lhs_e - p_lhs_e) == 0 and sp.simplify(n_rhs_e - (p_rhs_e - p_const)) == 0
    ):
        unchanged_side = format_expr(n_rhs_e) if sp.simplify(n_rhs_e - p_rhs_e) == 0 else format_expr(n_lhs_e)
        return {
            "ok": True,
            "verdict": "wrong",
            "diagnosis": "one_side_only",
            "result": result_str,
            "spoken_result": equation_to_spoken(n_lhs, n_rhs),
            "solved": False,
            "mark_term": unchanged_side,
            "message": f"Good instinct on which term to remove — look at {unchanged_side}, though. Did both sides get the same operation?",
        }

    # Rule 3: Divided one term and not the rest
    # e.g. 2x + 4 = 10 -> x + 4 = 5
    if p_var_part != 0 and p_const != 0:
        coeff = sp.Poly(p_lhs_e, var).LC() if var in p_lhs_e.free_symbols else 1
        if coeff not in (0, 1):
            partial_div_lhs = sp.simplify(p_var_part / coeff + p_const)
            partial_div_rhs = sp.simplify(p_rhs_e / coeff)
            if sp.simplify(n_lhs_e - partial_div_lhs) == 0 and sp.simplify(n_rhs_e - partial_div_rhs) == 0:
                return {
                    "ok": True,
                    "verdict": "wrong",
                    "diagnosis": "divided_one_term_only",
                    "result": result_str,
                    "spoken_result": equation_to_spoken(n_lhs, n_rhs),
                    "solved": False,
                    "mark_term": f"+ {format_expr(p_const)}" if p_const > 0 else format_expr(p_const),
                    "message": f"You divided {format_expr(p_var_part)} and {format_expr(p_rhs_e)} by {format_expr(coeff)} — remember every term on the left has to be divided too!",
                }

    # Rule 4: Multiplied bracket's first term only
    # e.g., 2(x + 3) = 14 -> 2x + 3 = 14
    raw_prev = _extract_raw_equation(prev_eq_str)
    if raw_prev:
        raw_lhs = raw_prev[0]
        if raw_lhs.is_Mul:
            factors = list(raw_lhs.args)
            num_factors = [f for f in factors if f.is_Number]
            add_factors = [f for f in factors if f.is_Add]
            if len(num_factors) == 1 and len(add_factors) == 1:
                k = num_factors[0]
                terms = list(add_factors[0].args)
                if len(terms) == 2:
                    # Only multiplied one of the two terms
                    mistake_a = sp.expand(k * terms[0] + terms[1])
                    mistake_b = sp.expand(terms[0] + k * terms[1])
                    if (sp.simplify(n_lhs_e - mistake_a) == 0 or sp.simplify(n_lhs_e - mistake_b) == 0) and sp.simplify(
                        n_rhs_e - p_rhs_e
                    ) == 0:
                        unmultiplied = terms[1] if sp.simplify(n_lhs_e - mistake_a) == 0 else terms[0]
                        return {
                            "ok": True,
                            "verdict": "wrong",
                            "diagnosis": "bracket_first_term_only",
                            "result": result_str,
                            "spoken_result": equation_to_spoken(n_lhs, n_rhs),
                            "solved": False,
                            "mark_term": f"+ {format_expr(unmultiplied)}" if unmultiplied.is_Number and unmultiplied > 0 else format_expr(unmultiplied),
                            "message": f"You multiplied the first term by {format_expr(k)}! Look at {format_expr(unmultiplied)} inside the bracket — does {format_expr(k)} multiply that term too?",
                        }

    # Rule 5: Combined an x term with a plain number
    # e.g., 3x + 5 = 20 -> 8x = 20
    if p_var_part != 0 and p_const != 0 and var in p_lhs_e.free_symbols:
        coeff = sp.Poly(p_lhs_e, var).LC()
        combined = sp.expand((coeff + p_const) * var)
        if sp.simplify(n_lhs_e - combined) == 0 and sp.simplify(n_rhs_e - p_rhs_e) == 0:
            return {
                "ok": True,
                "verdict": "wrong",
                "diagnosis": "combined_x_and_constant",
                "result": result_str,
                "spoken_result": equation_to_spoken(n_lhs, n_rhs),
                "solved": False,
                "mark_term": format_expr(n_lhs_e),
                "message": f"Careful with {format_expr(n_lhs_e)} — can we combine a {var}-term and a plain number directly?",
            }

    # Rule 6: Right method, arithmetic slip (same variable part as a valid next step, constant off!)
    if p_const != 0 and sp.simplify(n_lhs_e - p_var_part) == 0 and var not in n_rhs_e.free_symbols:
        return {
            "ok": True,
            "verdict": "wrong",
            "diagnosis": "arithmetic_slip",
            "result": result_str,
            "spoken_result": equation_to_spoken(n_lhs, n_rhs),
            "solved": False,
            "mark_term": format_expr(n_rhs_e),
            "message": f"Right method isolating {format_expr(p_var_part)}! Double-check the arithmetic on {format_expr(n_rhs_e)}.",
        }
    if solved and prev_sols:
        return {
            "ok": True,
            "verdict": "wrong",
            "diagnosis": "arithmetic_slip",
            "result": result_str,
            "spoken_result": equation_to_spoken(n_lhs, n_rhs),
            "solved": False,
            "mark_term": format_expr(n_rhs_e if n_lhs_e == var else n_lhs_e),
            "message": f"You isolated {var}, which is the right last step — double-check the division to get {format_expr(n_rhs_e if n_lhs_e == var else n_lhs_e)}.",
        }

    # Honest fallback when none of the 6 rules matches
    return {
        "ok": True,
        "verdict": "wrong",
        "diagnosis": "unknown_slip",
        "result": result_str,
        "spoken_result": equation_to_spoken(n_lhs, n_rhs),
        "solved": False,
        "mark_term": format_expr(n_lhs_e),
        "message": "That line doesn't quite match the one before. Walk me through what you did!",
    }


def next_algebra_hint(eq_str: str) -> dict[str, Any]:
    """Compute the canonical next move and all 4 hint-ladder rungs for a linear equation."""
    parsed = parse_equation(eq_str)
    if not parsed:
        return {}
    lhs, rhs, var = parsed
    raw = _extract_raw_equation(eq_str)

    if is_equation_solved(lhs, rhs, var):
        return {"done": True}

    # Step A: Expand brackets if present
    if raw and (str(raw[0]) != str(sp.expand(lhs)) or str(raw[1]) != str(sp.expand(rhs))):
        return {
            "action": "expand",
            "arg": "",
            "target_term": format_expr(raw[0]),
            "rungs": [
                {"level": 1, "name": "Notice", "text": "Notice the parentheses on the left — what needs to happen before we isolate x?"},
                {"level": 2, "name": "Point", "text": f"Look at {format_expr(raw[0])}. Let's distribute the outside number.", "mark_term": format_expr(raw[0])},
                {"level": 3, "name": "Name", "text": "Multiply the outside factor by EVERY term inside the brackets."},
                {"level": 4, "name": "Show", "text": "Let's expand the brackets together, then you take the next step.", "apply": {"op": "expand", "arg": ""}},
            ],
        }

    lhs_e, rhs_e = sp.expand(lhs), sp.expand(rhs)
    lhs_poly = sp.Poly(lhs_e, var) if var in lhs_e.free_symbols else None
    rhs_poly = sp.Poly(rhs_e, var) if var in rhs_e.free_symbols else None

    # Step B: Variable on both sides -> move smaller/RHS var term
    if lhs_poly and rhs_poly:
        rhs_v_coeff = rhs_poly.LC()
        rhs_v_term = rhs_v_coeff * var
        op = "subtract" if rhs_v_coeff > 0 else "add"
        arg = abs(rhs_v_coeff) * var
        verb = "subtracting" if op == "subtract" else "adding"
        return {
            "action": op,
            "arg": format_expr(arg),
            "target_term": format_expr(rhs_v_term),
            "rungs": [
                {"level": 1, "name": "Notice", "text": f"Notice {var} appears on both sides. How can we gather all {var} terms on one side?"},
                {"level": 2, "name": "Point", "text": f"Look at {format_expr(rhs_v_term)} on the right side.", "mark_term": format_expr(rhs_v_term)},
                {"level": 3, "name": "Name", "text": f"What undoes {format_expr(rhs_v_term)} on the right? Try {verb} {expr_to_spoken(arg)} from both sides."},
                {"level": 4, "name": "Show", "text": f"Let's apply that move to both sides, then you finish it.", "apply": {"op": op, "arg": str(arg)}},
            ],
        }

    # Ensure var is on LHS for hint naming
    active_side = lhs_e if lhs_poly else rhs_e
    const_term = active_side.subs(var, 0)

    # Step C: Eliminate constant on the variable side
    if const_term != 0:
        op = "subtract" if const_term > 0 else "add"
        mag = abs(const_term)
        display_term = f"+ {format_expr(mag)}" if const_term > 0 else f"− {format_expr(mag)}"
        doing_word = f"adding {number_to_words(mag)}" if const_term > 0 else f"subtracting {number_to_words(mag)}"
        return {
            "action": op,
            "arg": format_expr(mag),
            "target_term": display_term,
            "rungs": [
                {"level": 1, "name": "Notice", "text": f"What is still attached to {var} on its side?"},
                {"level": 2, "name": "Point", "text": f"Look right here at {display_term}.", "mark_term": display_term},
                {"level": 3, "name": "Name", "text": f"What operation undoes {doing_word}?"},
                {"level": 4, "name": "Show", "text": f"I'll do this one step on both sides, then the next move is yours.", "apply": {"op": op, "arg": str(mag)}},
            ],
        }

    # Step D: Divide by coefficient
    coeff = sp.Poly(active_side, var).LC() if var in active_side.free_symbols else 1
    if coeff != 1:
        if coeff.is_Rational and coeff.p == 1 and coeff.q != 1:
            op, mag = "multiply", abs(coeff.q)
            if coeff < 0:
                mag = -mag
            return {
                "action": op,
                "arg": format_expr(mag),
                "target_term": format_expr(active_side),
                "rungs": [
                    {"level": 1, "name": "Notice", "text": f"{var} is being divided right now — what is still attached to it?"},
                    {"level": 2, "name": "Point", "text": f"Look at {format_expr(active_side)}.", "mark_term": format_expr(active_side)},
                    {"level": 3, "name": "Name", "text": f"What undoes dividing by {number_to_words(mag)}?"},
                    {"level": 4, "name": "Show", "text": "Let's clear the denominator on both sides.", "apply": {"op": op, "arg": str(mag)}},
                ],
            }
        return {
            "action": "divide",
            "arg": format_expr(coeff),
            "target_term": format_expr(active_side),
            "rungs": [
                {"level": 1, "name": "Notice", "text": f"{var} is almost alone — what number is still multiplying {var}?"},
                {"level": 2, "name": "Point", "text": f"Look at the coefficient in {format_expr(active_side)}.", "mark_term": format_expr(active_side)},
                {"level": 3, "name": "Name", "text": f"What operation undoes multiplying by {number_to_words(coeff)}?"},
                {"level": 4, "name": "Show", "text": f"Let's divide both sides by {format_expr(coeff)}.", "apply": {"op": "divide", "arg": str(coeff)}},
            ],
        }
    return {"done": True}


# ── Linear Algebra & General Math Parsing + Verification ────────────────────


def parse_vector(text: str) -> list[sp.Expr] | None:
    """Parse spoken or typed vectors: '(4, 4)', '[4, 4]', '4 comma 4', '4 4', 'v = (4, 4)'."""
    s = normalize_spoken_math(text)
    s = re.sub(
        r"^(?:the\s+)?(?:result(?:ing)?\s+vector|vector|answer|result|point|v|u|w|a\s*\+\s*b|2v|proj)\s*(?:is|=|equals)?\s*",
        "",
        s,
        flags=re.I,
    ).strip().rstrip(".?!;")
    if not s:
        return None
    wrapped = (s.startswith("(") and s.endswith(")")) or (s.startswith("[") and s.endswith("]"))
    inner = s[1:-1].strip() if wrapped else s
    # Reject mismatched brackets
    if any(ch in inner for ch in "[]()"):
        return None
    if "," in inner or ";" in inner:
        raw_parts = [p.strip() for p in re.split(r"[,;]", inner) if p.strip()]
    elif wrapped or re.fullmatch(r"[+-]?\d+(?:\.\d+)?(?:/\d+)?(?:\s+[+-]?\d+(?:\.\d+)?(?:/\d+)?){1,3}", inner):
        raw_parts = inner.split()
    else:
        return None
    if len(raw_parts) < 2 or len(raw_parts) > 4:
        return None
    coords: list[sp.Expr] = []
    for part in raw_parts:
        val = parse_math_expr(part)
        if val is None or val.free_symbols:
            return None
        coords.append(sp.simplify(val))
    return coords


def parse_matrix(text: str) -> list[list[sp.Expr]] | None:
    """Parse matrices like '[[1, 2], [3, 4]]' or '1 2; 3 4'."""
    s = normalize_spoken_math(text)
    s = re.sub(r"^(?:matrix|a\s*=|b\s*=|rref\s*=|inverse\s*=|answer\s*(?:is|=))\s*", "", s, flags=re.I).strip()
    # Bracketed nested list [[1,2],[3,4]]
    m = re.search(r"\[\s*\[.+\]\s*\]", s)
    if m:
        body = m.group(0)
        rows_raw = re.findall(r"\[([^\[\]]+)\]", body)
        rows: list[list[sp.Expr]] = []
        for r in rows_raw:
            cells = [parse_math_expr(c.strip()) for c in re.split(r"[,\s]+", r.strip()) if c.strip()]
            if not cells or any(c is None for c in cells):
                return None
            rows.append([sp.simplify(c) for c in cells if c is not None])
        if rows and len({len(r) for r in rows}) == 1:
            return rows
    # Semicolon separated rows: "1, 2; 3, 4"
    if ";" in s:
        row_strs = [r.strip().strip("[]()") for r in s.split(";") if r.strip()]
        if len(row_strs) >= 2:
            rows = []
            for r in row_strs:
                cells = [parse_math_expr(c.strip()) for c in re.split(r"[,\s]+", r.strip()) if c.strip()]
                if not cells or any(c is None for c in cells):
                    return None
                rows.append([sp.simplify(c) for c in cells if c is not None])
            if rows and len({len(r) for r in rows}) == 1:
                return rows
    return None


def parse_scalar(text: str) -> sp.Expr | None:
    """Parse a scalar numeric answer (possibly with prefix like 'det =', 'x =', 'dot product is')."""
    s = normalize_spoken_math(text)
    s = re.sub(
        r"^(?:the\s+)?(?:answer|result|determinant|det|trace|rank|norm|length|magnitude|"
        r"dot\s+product|slope|area|integral|eigenvalue|x|y|c|k|lambda)\s*(?:is|=|equals)?\s*",
        "",
        s,
        flags=re.I,
    ).strip().rstrip(".?!;")
    if not s or "=" in s or "," in s:
        return None
    val = parse_math_expr(s)
    if val is None or val.free_symbols:
        return None
    return sp.simplify(val)


def parse_number_set(text: str) -> list[sp.Expr] | None:
    """Parse a set/list of numbers such as eigenvalues '3 and 1' or '3, 1'."""
    s = normalize_spoken_math(text)
    s = re.sub(r"^(?:the\s+)?(?:eigenvalues?|roots?|solutions?|lambdas?)\s*(?:are|is|=)?\s*", "", s, flags=re.I)
    s = re.sub(r"\band\b", ",", s, flags=re.I).strip().strip("[](){}").rstrip(".?!;")
    parts = [p.strip() for p in s.split(",") if p.strip()]
    if not parts:
        return None
    vals: list[sp.Expr] = []
    for p in parts:
        p = re.sub(r"^(?:lambda|λ|x|y)\s*_?\d?\s*=\s*", "", p, flags=re.I).strip()
        v = parse_math_expr(p)
        if v is None or v.free_symbols:
            return None
        vals.append(sp.simplify(v))
    return vals


def format_vector(vec: list[sp.Expr | float | int]) -> str:
    return "(" + ", ".join(format_expr(sp.nsimplify(v, rational=True)) for v in vec) + ")"


def format_matrix(mat: list[list[sp.Expr | float | int]]) -> str:
    rows = ["[" + ", ".join(format_expr(sp.nsimplify(c, rational=True)) for c in row) + "]" for row in mat]
    return "[" + ", ".join(rows) + "]"


def _approx_equal(a: sp.Expr, b: sp.Expr, tol: float = 1e-3) -> bool:
    try:
        if sp.simplify(a - b) == 0:
            return True
    except Exception:
        pass
    try:
        return abs(float(a.evalf()) - float(b.evalf())) <= tol
    except Exception:
        return False


def check_structured_answer(user_text: str, problem: dict[str, Any]) -> dict[str, Any] | None:
    """Verify a learner's spoken/typed answer or partial step against a Linear Algebra / Calculus problem."""
    answer_type = problem.get("answer_type", "scalar")
    expected = problem.get("answer")
    kind = problem.get("check_kind", "")

    # 1. Vector answer check
    if answer_type == "vector" and isinstance(expected, list):
        exp_vec = [sp.nsimplify(v, rational=True) for v in expected]
        got_vec = parse_vector(user_text)
        if got_vec is not None:
            got_display = format_vector(got_vec)
            if len(got_vec) == len(exp_vec) and all(_approx_equal(a, b) for a, b in zip(got_vec, exp_vec)):
                return {
                    "verdict": "solved",
                    "learner_line": got_display,
                    "spoken_result": f"vector {', '.join(expr_to_spoken(c) for c in got_vec)}",
                    "diagnosis": None,
                    "mark_term": None,
                    "message": f"Yes! {got_display} is right on target.",
                }
            # Diagnose common vector slips!
            if len(got_vec) == len(exp_vec):
                # Swapped x and y?
                if len(exp_vec) == 2 and _approx_equal(got_vec[0], exp_vec[1]) and _approx_equal(got_vec[1], exp_vec[0]):
                    return {
                        "verdict": "wrong",
                        "learner_line": got_display,
                        "spoken_result": got_display,
                        "diagnosis": "swapped_components",
                        "mark_term": got_display,
                        "message": "You have the exact right numbers, just swapped! Check which component goes first (x) and which goes second (y).",
                    }
                # Got one component right!
                right_idx = [i for i, (a, b) in enumerate(zip(got_vec, exp_vec)) if _approx_equal(a, b)]
                if right_idx:
                    wrong_idx = [i for i in range(len(exp_vec)) if i not in right_idx][0]
                    comp_name = ["first (x)", "second (y)", "third (z)"][wrong_idx]
                    return {
                        "verdict": "wrong",
                        "learner_line": got_display,
                        "spoken_result": got_display,
                        "diagnosis": "vector_component_slip",
                        "mark_term": format_expr(got_vec[wrong_idx]),
                        "message": f"Your {'first' if right_idx[0] == 0 else 'second'} component matches! Take another look at the {comp_name} component ({format_expr(got_vec[wrong_idx])}).",
                    }
            return {
                "verdict": "wrong",
                "learner_line": got_display,
                "spoken_result": got_display,
                "diagnosis": "vector_mismatch",
                "mark_term": got_display,
                "message": "Not quite that vector yet — try checking each component one at a time.",
            }

        # Check partial component step! e.g. "first component is 4" or "3 + 1 = 4"
        comp_match = re.search(
            r"(?:first|x|top)\s*(?:component|entry|coordinate)?\s*(?:is|=|equals|becomes)\s*([+-]?\d+(?:/\d+)?(?:\.\d+)?)",
            normalize_spoken_math(user_text),
            re.I,
        )
        if comp_match:
            val = parse_math_expr(comp_match.group(1))
            if val is not None:
                ok = _approx_equal(val, exp_vec[0])
                return {
                    "verdict": "progress" if ok else "wrong",
                    "learner_line": f"x₁ = {format_expr(val)}",
                    "spoken_result": f"first component is {expr_to_spoken(val)}",
                    "diagnosis": None if ok else "vector_component_slip",
                    "mark_term": None if ok else format_expr(val),
                    "message": "Nice! That's the right first component — what about the second?" if ok else "Check the arithmetic for the first component.",
                }
        comp2_match = re.search(
            r"(?:second|y|bottom)\s*(?:component|entry|coordinate)?\s*(?:is|=|equals|becomes)\s*([+-]?\d+(?:/\d+)?(?:\.\d+)?)",
            normalize_spoken_math(user_text),
            re.I,
        )
        if comp2_match and len(exp_vec) >= 2:
            val = parse_math_expr(comp2_match.group(1))
            if val is not None:
                ok = _approx_equal(val, exp_vec[1])
                return {
                    "verdict": "progress" if ok else "wrong",
                    "learner_line": f"x₂ = {format_expr(val)}",
                    "spoken_result": f"second component is {expr_to_spoken(val)}",
                    "diagnosis": None if ok else "vector_component_slip",
                    "mark_term": None if ok else format_expr(val),
                    "message": "That second component is spot on! Put both together as a vector." if ok else "Double-check the second component.",
                }

    # 2. Matrix answer check
    if answer_type == "matrix" and isinstance(expected, list):
        exp_mat = [[sp.nsimplify(c, rational=True) for c in row] for row in expected]
        got_mat = parse_matrix(user_text)
        if got_mat is not None:
            got_display = format_matrix(got_mat)
            if len(got_mat) == len(exp_mat) and len(got_mat[0]) == len(exp_mat[0]):
                if all(
                    _approx_equal(got_mat[r][c], exp_mat[r][c])
                    for r in range(len(exp_mat))
                    for c in range(len(exp_mat[0]))
                ):
                    return {
                        "verdict": "solved",
                        "learner_line": got_display,
                        "spoken_result": "correct matrix",
                        "diagnosis": None,
                        "mark_term": None,
                        "message": "Every entry in that matrix checks out! Nice work.",
                    }
                # Check if they transposed it by mistake!
                if len(got_mat) == len(got_mat[0]) and all(
                    _approx_equal(got_mat[r][c], exp_mat[c][r])
                    for r in range(len(exp_mat))
                    for c in range(len(exp_mat[0]))
                ):
                    return {
                        "verdict": "wrong",
                        "learner_line": got_display,
                        "spoken_result": "transposed matrix",
                        "diagnosis": "matrix_transposed_slip",
                        "mark_term": got_display,
                        "message": "Every number is right, just flipped across the diagonal! Check rows versus columns.",
                    }
            return {
                "verdict": "wrong",
                "learner_line": got_display,
                "spoken_result": "matrix",
                "diagnosis": "matrix_entry_slip",
                "mark_term": got_display,
                "message": "Close — check each row-by-column entry carefully.",
            }

    # 3. Number set (e.g., eigenvalues)
    if answer_type == "number_set" and isinstance(expected, list):
        exp_vals = sorted([sp.nsimplify(v, rational=True) for v in expected], key=lambda v: float(v.evalf()))
        got_vals = parse_number_set(user_text)
        if got_vals is not None:
            got_sorted = sorted(got_vals, key=lambda v: float(v.evalf()))
            got_display = "λ = " + ", ".join(format_expr(v) for v in got_vals)
            if len(got_sorted) == len(exp_vals) and all(_approx_equal(a, b) for a, b in zip(got_sorted, exp_vals)):
                return {
                    "verdict": "solved",
                    "learner_line": got_display,
                    "spoken_result": "eigenvalues " + " and ".join(expr_to_spoken(v) for v in got_vals),
                    "diagnosis": None,
                    "mark_term": None,
                    "message": f"Exactly right! Those eigenvalues ({', '.join(format_expr(v) for v in got_vals)}) match the trace and determinant.",
                }
            # Partial eigenvalue!
            if len(got_vals) == 1 and any(_approx_equal(got_vals[0], e) for e in exp_vals):
                return {
                    "verdict": "progress",
                    "learner_line": f"λ₁ = {format_expr(got_vals[0])}",
                    "spoken_result": f"first eigenvalue {expr_to_spoken(got_vals[0])}",
                    "diagnosis": None,
                    "mark_term": None,
                    "message": f"Yes, {format_expr(got_vals[0])} is one eigenvalue! Remember the trace equals the sum of eigenvalues — what's the other one?",
                }
            return {
                "verdict": "wrong",
                "learner_line": got_display,
                "spoken_result": got_display,
                "diagnosis": "eigenvalue_slip",
                "mark_term": got_display,
                "message": "Check two quick invariants: the eigenvalues must add up to the trace and multiply to the determinant!",
            }

    # 4. Symbolic expression (e.g., Calculus derivative like '3x^2 - 2')
    if answer_type == "expression" and isinstance(expected, str):
        exp_expr = parse_math_expr(expected)
        cleaned = re.sub(r"^(?:f'\(x\)|dy/dx|derivative|answer|y')\s*(?:=|is|equals)\s*", "", normalize_spoken_math(user_text), flags=re.I).strip()
        got_expr = parse_math_expr(cleaned)
        if exp_expr is not None and got_expr is not None:
            got_display = format_expr(got_expr)
            if sp.simplify(exp_expr - got_expr) == 0:
                return {
                    "verdict": "solved",
                    "learner_line": got_display,
                    "spoken_result": expr_to_spoken(got_expr),
                    "diagnosis": None,
                    "mark_term": None,
                    "message": f"Spot on! The derivative is {got_display}.",
                }
            return {
                "verdict": "wrong",
                "learner_line": got_display,
                "spoken_result": expr_to_spoken(got_expr),
                "diagnosis": "expression_slip",
                "mark_term": got_display,
                "message": "Close — check the power rule on each term (bring the exponent down, then reduce the exponent by 1).",
            }

    # 5. Keyword / conceptual classification (e.g., 'independent' / 'dependent' / 'orthogonal')
    if answer_type == "keyword" and isinstance(expected, str):
        low = user_text.lower()
        target = expected.lower()
        opposites = {
            "independent": "dependent",
            "dependent": "independent",
            "orthogonal": "not orthogonal",
            "invertible": "singular",
            "singular": "invertible",
            "symmetric": "not symmetric",
        }
        opp = opposites.get(target)
        # Check opposite first if it contains the target as substring (e.g. "not orthogonal" vs "orthogonal")
        if opp and re.search(rf"\b{re.escape(opp)}\b", low) and not (len(target) > len(opp) and re.search(rf"\b{re.escape(target)}\b", low)):
            return {
                "verdict": "wrong",
                "learner_line": opp.capitalize(),
                "spoken_result": opp,
                "diagnosis": "concept_opposite",
                "mark_term": opp.capitalize(),
                "message": f"Take a close look at the visual or determinant — does the space collapse or stay full?",
            }
        if re.search(rf"\b{re.escape(target)}\b", low):
            return {
                "verdict": "solved",
                "learner_line": target.capitalize(),
                "spoken_result": target,
                "diagnosis": None,
                "mark_term": None,
                "message": f"Yes — {target}! You nailed the structure.",
            }

    # 6. Scalar numeric answer (dot product, determinant, rank, norm, integral, etc.)
    if answer_type == "scalar" and expected is not None:
        exp_val = sp.nsimplify(expected, rational=True)
        got_val = parse_scalar(user_text)
        if got_val is not None:
            got_display = format_expr(got_val)
            if _approx_equal(got_val, exp_val):
                return {
                    "verdict": "solved",
                    "learner_line": got_display,
                    "spoken_result": expr_to_spoken(got_val),
                    "diagnosis": None,
                    "mark_term": None,
                    "message": f"Exactly right — {got_display}!",
                }
            # Domain-specific Linear Algebra slip diagnoses!
            meta = problem.get("meta") or {}
            if kind == "determinant" and "matrix" in meta:
                [[a, b], [c, d]] = meta["matrix"]
                if _approx_equal(got_val, sp.nsimplify(a * d + b * c)):
                    return {
                        "verdict": "wrong",
                        "learner_line": f"det = {got_display}",
                        "spoken_result": expr_to_spoken(got_val),
                        "diagnosis": "determinant_sign_slip",
                        "mark_term": got_display,
                        "message": "You multiplied the diagonals right, just watch the sign between them — is it ad + bc or ad − bc?",
                    }
                if _approx_equal(got_val, sp.nsimplify(b * c - a * d)):
                    return {
                        "verdict": "wrong",
                        "learner_line": f"det = {got_display}",
                        "spoken_result": expr_to_spoken(got_val),
                        "diagnosis": "determinant_order_slip",
                        "mark_term": got_display,
                        "message": "Exact magnitude, flipped sign! Main diagonal (ad) comes first, then subtract bc.",
                    }
            if kind == "norm" and "vector" in meta:
                vx, vy = meta["vector"]
                if _approx_equal(got_val, sp.nsimplify(vx**2 + vy**2)):
                    return {
                        "verdict": "wrong",
                        "learner_line": f"‖v‖ = {got_display}",
                        "spoken_result": expr_to_spoken(got_val),
                        "diagnosis": "forgot_sqrt_norm",
                        "mark_term": got_display,
                        "message": f"Nice work finding the sum of squares ({got_display})! What's the one final step to get length from length squared?",
                    }
            return {
                "verdict": "wrong",
                "learner_line": got_display,
                "spoken_result": expr_to_spoken(got_val),
                "diagnosis": "arithmetic_slip",
                "mark_term": got_display,
                "message": "Not quite that number — check each term and sign once more.",
            }

    # Check if user stated an intermediate arithmetic equation like "3 * 4 = 12" or "2 + 2 = 4"
    eq_match = parse_equation(user_text)
    if eq_match:
        lhs, rhs, _ = eq_match
        if not lhs.free_symbols and not rhs.free_symbols:
            is_true = sp.simplify(lhs - rhs) == 0
            line_str = format_equation(lhs, rhs)
            return {
                "verdict": "progress" if is_true else "wrong",
                "learner_line": line_str,
                "spoken_result": equation_to_spoken(lhs, rhs),
                "diagnosis": None if is_true else "arithmetic_slip",
                "mark_term": None if is_true else format_expr(rhs),
                "message": f"Good calculation ({line_str})! Keep going." if is_true else f"Double-check {line_str}.",
            }

    return None


# ── Main Turn Interpreter (Fast <15ms Spoken/Typed Step Interpreter) ────────


def parse_operation_intent(text: str, current_eq_str: str = "") -> tuple[str, str] | None:
    """Detect spoken operations like 'add 5 to both sides', 'subtract 2x', 'divide by 3', 'expand',
    as well as elliptical corrections like 'oh, subtract' using the current equation context."""
    s = normalize_spoken_math(text)
    if re.search(r"\b(?:expand|distribute|multiply\s+out)\b", s, re.I):
        return ("expand", "")

    patterns = [
        ("add", r"\b(?:add|plus)\s+([+-]?[\da-zA-Z./^*]+(?:\s*[\da-zA-Z]+)?)\b"),
        ("subtract", r"\b(?:subtract|minus|take\s+away)\s+([+-]?[\da-zA-Z./^*]+(?:\s*[\da-zA-Z]+)?)\b"),
        ("divide", r"\b(?:divide(?:\s+both\s+sides)?\s+by|split\s+by)\s+([+-]?[\da-zA-Z./^*]+)\b"),
        ("multiply", r"\b(?:multiply(?:\s+both\s+sides)?\s+by|times)\s+([+-]?[\da-zA-Z./^*]+)\b"),
    ]
    for op, pat in patterns:
        m = re.search(pat, s, re.I)
        if m:
            raw_arg = m.group(1).strip()
            # Avoid accidentally matching "add these vectors" or "add the components"
            if re.match(r"^(?:these|the|them|both|it|up|each|matching|vectors?)$", raw_arg, re.I):
                continue
            # Clean trailing filler like "5 from" or "5 to"
            raw_arg = re.sub(r"\s+(?:from|to|on|both|sides).*$", "", raw_arg, flags=re.I).strip()
            if parse_math_expr(raw_arg) is not None:
                return (op, raw_arg)

    # Elliptical correction like "oh, subtract" or "wait, divide" -> infer from active equation
    if current_eq_str:
        bare = re.search(r"\b(add|subtract|minus|divide|multiply)\b", s, re.I)
        if bare and len(s.split()) <= 5:
            verb = bare.group(1).lower()
            op = "subtract" if verb == "minus" else verb
            hint = next_algebra_hint(current_eq_str)
            if hint and hint.get("action") == op and hint.get("arg"):
                return (op, str(hint["arg"]))
            parsed = parse_equation(current_eq_str)
            if parsed:
                lhs, _, var = parsed
                lhs_e = sp.expand(lhs)
                const = lhs_e.subs(var, 0)
                if op in ("add", "subtract") and const != 0:
                    return (op, str(abs(const)))
                if op == "divide" and var in lhs_e.free_symbols:
                    coeff = sp.Poly(lhs_e, var).LC()
                    if coeff not in (0, 1):
                        return ("divide", str(coeff))
    return None


def interpret_learner_utterance(
    utterance: str,
    context: dict[str, Any],
) -> dict[str, Any]:
    """Interpret a learner's spoken or typed utterance against the live board context.

    Returns a structured action packet so the board can write the learner's step in
    their own colour immediately (<50ms), before the LLM voice reply even starts.
    """
    raw = (utterance or "").strip()
    if not raw:
        return {"kind": "empty", "board_commands": []}

    if _THINKING_PATTERNS.match(raw):
        return {
            "kind": "thinking",
            "board_commands": [],
            "message": "Take your time — I'm listening.",
        }

    if _REPAIR_PATTERNS.match(raw):
        return {
            "kind": "repair",
            "board_commands": [{"cmd": "undo_learner_line"}],
            "message": "No problem, let's scratch that last line. Try saying or typing it again.",
        }

    if _HINT_PATTERNS.search(raw):
        return {
            "kind": "hint_request",
            "board_commands": [],
            "message": "Hint requested.",
        }

    mode = context.get("mode", "guided")
    current_eq = context.get("current_equation") or ""
    problem = context.get("problem") or {}

    # Check if learner is bringing a brand-new problem by voice!
    bring_match = re.search(
        r"(?:help\s+me\s+solve|let(?:'s| us)\s+solve|can\s+(?:we|you)\s+solve|i\s+have\s+to\s+solve|new\s+problem[:\s]*)\s*(.+)",
        raw,
        re.I,
    )
    if bring_match:
        candidate = bring_match.group(1).strip()
        eq = parse_equation(candidate)
        if eq:
            lhs, rhs, var = eq
            eq_str = format_equation(lhs, rhs)
            stage = build_lines_stage_from_equation(lhs, rhs, var)
            return {
                "kind": "new_problem",
                "verdict": "new_problem",
                "problem_text": eq_str,
                "current_equation": eq_str,
                "spoken_result": equation_to_spoken(lhs, rhs),
                "next_hint": next_algebra_hint(eq_str),
                "board_commands": [
                    {"cmd": "problem", "math": eq_str, "title": "Your Problem", "author": "learner"},
                    {"cmd": "visual", "stage": stage},
                ],
                "message": f"Got it — {eq_str} is on the board. What would you do first to get {var} alone?",
            }

    # Visual request on current problem
    if _VISUAL_REQUEST_PATTERNS.search(raw):
        if current_eq:
            eq = parse_equation(current_eq)
            if eq:
                stage = build_lines_stage_from_equation(*eq)
                return {
                    "kind": "visual_request",
                    "board_commands": [{"cmd": "visual", "stage": stage}],
                    "message": "Here's the crossing-lines graph — try dragging the flat line!",
                }
        # Free explore visual check (matrix / curve / vector in utterance)
        vis = infer_visual_from_free_text(raw)
        if vis:
            return {
                "kind": "visual_request",
                "board_commands": [{"cmd": "visual", "stage": vis}],
                "message": f"Put {vis.get('title', 'that visual')} on the stage!",
            }
        return {"kind": "question", "board_commands": []}

    # Active algebra equation step (either guided linear equation OR open-canvas equation)
    if current_eq and (problem.get("answer_type") == "equation" or mode == "explore"):
        # 1. Operation on both sides ("add 5 to both sides", "subtract 5", "oh, subtract", "divide by 3")
        op_intent = parse_operation_intent(raw, current_eq)
        if op_intent:
            op, arg = op_intent
            res = apply_algebra_operation(current_eq, op, arg)
            if res.get("ok"):
                cmds: list[dict[str, Any]] = []
                if res.get("both_sides"):
                    cmds.append({
                        "cmd": "both_sides",
                        "operation": res.get("operation_label", ""),
                        "both_sides_math": res["both_sides"],
                        "result_math": res["result"],
                        "author": "learner",
                        "pencilled": True,
                        "verdict": res["verdict"],
                        "diagnosis": res.get("diagnosis"),
                        "mark_term": res.get("mark_term"),
                        "message": res.get("message", ""),
                    })
                else:
                    cmds.append({
                        "cmd": "line",
                        "label": res.get("operation_label", "Your step"),
                        "math": res["result"],
                        "author": "learner",
                        "pencilled": True,
                        "verdict": res["verdict"],
                        "diagnosis": res.get("diagnosis"),
                        "mark_term": res.get("mark_term"),
                        "message": res.get("message", ""),
                    })
                # Keep current_equation anchored on unhelpful detours so "Oh, subtract!" cleanly recovers
                return {
                    "kind": "operation",
                    "verdict": res["verdict"],
                    "current_equation": res["result"] if res["verdict"] in ("progress", "solved") else current_eq,
                    "result": res["result"],
                    "spoken_result": res.get("spoken_result", ""),
                    "diagnosis": res.get("diagnosis"),
                    "mark_term": res.get("mark_term"),
                    "solved": bool(res.get("solved")),
                    "next_hint": res.get("next_hint"),
                    "message": res.get("message", ""),
                    "board_commands": cmds,
                }

        # 2. Proposed equation ("3x = 15", "x = 5", "3x + 10 = 25")
        proposed_eq = parse_equation(raw)
        if proposed_eq:
            res = diagnose_equation_slip(current_eq, raw)
            if res.get("ok"):
                cmds = [{
                    "cmd": "line",
                    "label": "Your step",
                    "math": res["result"],
                    "author": "learner",
                    "pencilled": True,
                    "verdict": res["verdict"],
                    "diagnosis": res.get("diagnosis"),
                    "mark_term": res.get("mark_term"),
                    "message": res.get("message", ""),
                }]
                return {
                    "kind": "equation",
                    "verdict": res["verdict"],
                    "current_equation": res["result"] if res["verdict"] in ("progress", "solved") else current_eq,
                    "result": res["result"],
                    "spoken_result": res.get("spoken_result", ""),
                    "diagnosis": res.get("diagnosis"),
                    "mark_term": res.get("mark_term"),
                    "solved": bool(res.get("solved")),
                    "next_hint": res.get("next_hint"),
                    "message": res.get("message", ""),
                    "board_commands": cmds,
                }

        # 3. Bare scalar answer when only 1 step remains or user just says "5"
        scalar = parse_scalar(raw)
        if scalar is not None:
            parsed_cur = parse_equation(current_eq)
            if parsed_cur:
                var = parsed_cur[2]
                res = diagnose_equation_slip(current_eq, f"{var} = {scalar}")
                if res.get("ok"):
                    return {
                        "kind": "answer",
                        "verdict": res["verdict"],
                        "current_equation": res["result"] if res["verdict"] == "solved" else current_eq,
                        "result": res["result"],
                        "spoken_result": res.get("spoken_result", ""),
                        "diagnosis": res.get("diagnosis"),
                        "mark_term": res.get("mark_term"),
                        "solved": bool(res.get("solved")),
                        "message": res.get("message", ""),
                        "board_commands": [{
                            "cmd": "line",
                            "label": "Your answer",
                            "math": res["result"],
                            "author": "learner",
                            "pencilled": True,
                            "verdict": res["verdict"],
                            "diagnosis": res.get("diagnosis"),
                            "mark_term": res.get("mark_term"),
                            "message": res.get("message", ""),
                        }],
                    }

    # Guided Linear Algebra / Calculus structured problem check!
    if problem and problem.get("answer_type") and problem.get("answer_type") != "equation":
        checked = check_structured_answer(raw, problem)
        if checked is not None:
            return {
                "kind": "step",
                "verdict": checked["verdict"],
                "result": checked["learner_line"],
                "spoken_result": checked["spoken_result"],
                "diagnosis": checked.get("diagnosis"),
                "mark_term": checked.get("mark_term"),
                "solved": checked["verdict"] == "solved",
                "message": checked["message"],
                "board_commands": [{
                    "cmd": "line",
                    "label": "Your step" if checked["verdict"] != "solved" else "Your answer",
                    "math": checked["learner_line"],
                    "author": "learner",
                    "pencilled": True,
                    "verdict": checked["verdict"],
                    "diagnosis": checked.get("diagnosis"),
                    "mark_term": checked.get("mark_term"),
                    "message": checked["message"],
                }],
            }

    # Open Canvas ("Just Talk") mode: if learner states a standalone equation, vector, matrix, or expression,
    # immediately pencil it onto the canvas in their own colour AND surface a fitting visual!
    if mode == "explore":
        eq = parse_equation(raw)
        if eq:
            lhs, rhs, var = eq
            eq_str = format_equation(lhs, rhs)
            stage = build_lines_stage_from_equation(lhs, rhs, var)
            return {
                "kind": "new_problem",
                "verdict": "new_problem",
                "problem_text": eq_str,
                "current_equation": eq_str,
                "spoken_result": equation_to_spoken(lhs, rhs),
                "next_hint": next_algebra_hint(eq_str),
                "message": f"I put {eq_str} on the board in your colour. What should we try first?",
                "board_commands": [
                    {"cmd": "problem", "math": eq_str, "title": "Exploring an equation", "author": "learner"},
                    {"cmd": "visual", "stage": stage},
                ],
            }
        mat = parse_matrix(raw)
        if mat and len(mat) == 2 and len(mat[0]) == 2:
            mat_float = [[float(c.evalf()) for c in row] for row in mat]
            stage = build_matrix_transform_stage(mat_float, title=f"Transformation {format_matrix(mat)}")
            return {
                "kind": "matrix",
                "verdict": "info",
                "result": format_matrix(mat),
                "message": f"Plotted {format_matrix(mat)} on the transformation grid — drag i-hat and j-hat!",
                "board_commands": [
                    {"cmd": "line", "label": "Your matrix", "math": f"A = {format_matrix(mat)}", "author": "learner", "pencilled": True, "verdict": "progress"},
                    {"cmd": "visual", "stage": stage},
                ],
            }
        vec = parse_vector(raw)
        if vec and len(vec) == 2:
            vx, vy = float(vec[0].evalf()), float(vec[1].evalf())
            v_str = format_vector(vec)
            stage = {
                "kind": "vectors",
                "mode": "single",
                "title": f"Vector v = {v_str}",
                "vectors": [{"id": "v", "label": "v", "x": vx, "y": vy, "color": "#0e8a8a", "draggable": True}],
            }
            return {
                "kind": "vector",
                "verdict": "info",
                "result": v_str,
                "message": f"Put {v_str} on the board in your colour.",
                "board_commands": [
                    {"cmd": "line", "label": "Your vector", "math": f"v = {v_str}", "author": "learner", "pencilled": True, "verdict": "progress"},
                    {"cmd": "visual", "stage": stage},
                ],
            }
        vis = infer_visual_from_free_text(raw)
        if vis:
            return {
                "kind": "visual_request",
                "verdict": "info",
                "message": f"Surfaced {vis.get('title', 'a visual')} to explore together.",
                "board_commands": [{"cmd": "visual", "stage": vis}],
            }

    return {"kind": "question", "board_commands": []}


# ── Interactive Stage Builders & Qwen Math/Visual Tool Helpers ──────────────


def build_lines_stage_from_equation(lhs: sp.Expr, rhs: sp.Expr, var: sp.Symbol = X) -> dict[str, Any]:
    """Turn a linear equation like 3x + 5 = 20 into an interactive crossing-lines graph!"""
    lhs_e = sp.expand(lhs)
    rhs_e = sp.expand(rhs)
    sols = solve_linear_equation(lhs_e, rhs_e, var)
    x_sol = float(sols[0].evalf()) if sols and sols[0].is_real else 0.0

    # Extract slopes & intercepts for y = lhs(x) and y = rhs(x)
    m1 = float(sp.diff(lhs_e, var).evalf()) if var in lhs_e.free_symbols else 0.0
    b1 = float(lhs_e.subs(var, 0).evalf())
    m2 = float(sp.diff(rhs_e, var).evalf()) if var in rhs_e.free_symbols else 0.0
    b2 = float(rhs_e.subs(var, 0).evalf())
    y_sol = m1 * x_sol + b1

    # Choose nice viewport covering both origin and intersection
    x_span = max(8.0, abs(x_sol) * 1.6 + 3.0)
    y_span = max(12.0, abs(y_sol) * 1.45 + 6.0, abs(b1) + 5.0, abs(b2) + 5.0)
    x_min = min(-2.0, math.floor(x_sol - x_span * 0.4))
    x_max = max(8.0, math.ceil(x_sol + x_span * 0.6))
    y_min = min(-4.0, math.floor(min(y_sol, b1, b2) - y_span * 0.25))
    y_max = max(12.0, math.ceil(max(y_sol, b1, b2) + y_span * 0.35))

    return {
        "kind": "lines",
        "title": f"Crossing Lines · {format_equation(lhs, rhs)}",
        "subtitle": "Drag the horizontal line up or down to solve new equations visually!",
        "equation": format_equation(lhs, rhs),
        "lines": [
            {"id": "l1", "m": m1, "b": b1, "label": f"y = {format_expr(lhs_e)}", "color": "#6858d6", "draggable": False},
            {"id": "l2", "m": m2, "b": b2, "label": f"y = {format_expr(rhs_e)}", "color": "#0e8a8a", "draggable": True},
        ],
        "intersection": {"x": round(x_sol, 3), "y": round(y_sol, 3)},
        "bounds": {"xMin": x_min, "xMax": x_max, "yMin": y_min, "yMax": y_max},
    }


def build_matrix_transform_stage(
    matrix: list[list[float]],
    vectors: list[list[float]] | None = None,
    title: str = "2D Linear Transformation",
    show_eigen: bool = False,
) -> dict[str, Any]:
    """Build an interactive 2D linear transformation stage with exact determinant & real eigenvectors."""
    a, b = float(matrix[0][0]), float(matrix[0][1])
    c, d = float(matrix[1][0]), float(matrix[1][1])
    det = round(a * d - b * c, 4)
    trace = round(a + d, 4)

    eigen_info: list[dict[str, Any]] = []
    try:
        arr = np.array([[a, b], [c, d]], dtype=float)
        vals, vecs = np.linalg.eig(arr)
        for i in range(len(vals)):
            if abs(vals[i].imag) < 1e-6:
                vx, vy = float(vecs[0, i].real), float(vecs[1, i].real)
                norm = math.hypot(vx, vy) or 1.0
                eigen_info.append({
                    "lambda": round(float(vals[i].real), 3),
                    "x": round(vx / norm * 2.0, 3),
                    "y": round(vy / norm * 2.0, 3),
                })
    except Exception:
        pass

    extra_vecs = []
    for idx, v in enumerate(vectors or []):
        if len(v) >= 2:
            extra_vecs.append({
                "id": f"v{idx+1}",
                "label": f"v{idx+1}" if len(vectors or []) > 1 else "v",
                "x": float(v[0]),
                "y": float(v[1]),
                "color": "#d97724" if idx == 0 else "#c84b7d",
            })

    return {
        "kind": "matrix_transform",
        "title": title,
        "subtitle": "Drag î or ĵ to warp space live and watch det(A) respond.",
        "matrix": [[a, b], [c, d]],
        "det": det,
        "trace": trace,
        "showEigen": show_eigen,
        "eigenvectors": eigen_info,
        "vectors": extra_vecs,
        "t": 1.0,
    }


def sample_curve_stage(expr_str: str, x_min: float = -5.0, x_max: float = 5.0, title: str = "", show_tangent: bool = True, x0: float = 1.0) -> dict[str, Any]:
    """Sample a 1-variable SymPy function cleanly for offline SVG plotting."""
    cleaned = re.sub(r"^(?:f\(x\)|y)\s*=\s*", "", normalize_spoken_math(expr_str), flags=re.I).strip()
    expr = parse_math_expr(cleaned) or X**2
    deriv = sp.diff(expr, X)
    f_num = sp.lambdify(X, expr, "numpy")
    df_num = sp.lambdify(X, deriv, "numpy")

    xs = np.linspace(x_min, x_max, 140)
    pts: list[list[float]] = []
    ys_valid: list[float] = []
    for xv in xs:
        try:
            yv = float(f_num(float(xv)))
            if math.isfinite(yv) and abs(yv) < 100:
                pts.append([round(float(xv), 3), round(yv, 3)])
                ys_valid.append(yv)
        except Exception:
            continue

    y_min = min(-4.0, math.floor(min(ys_valid) - 1)) if ys_valid else -5.0
    y_max = max(6.0, math.ceil(max(ys_valid) + 1)) if ys_valid else 5.0
    y0 = float(f_num(x0)) if math.isfinite(float(f_num(x0))) else 0.0
    slope0 = float(df_num(x0)) if math.isfinite(float(df_num(x0))) else 0.0

    return {
        "kind": "curve",
        "title": title or f"f(x) = {format_expr(expr)}",
        "subtitle": "Drag the glowing point along the curve to inspect slope f'(x) live.",
        "expr": format_expr(expr),
        "derivative": format_expr(deriv),
        "points": pts,
        "showTangent": show_tangent,
        "x0": round(x0, 2),
        "y0": round(y0, 3),
        "slope0": round(slope0, 3),
        "bounds": {"xMin": x_min, "xMax": x_max, "yMin": max(-20.0, y_min), "yMax": min(20.0, y_max)},
    }


def infer_visual_from_free_text(text: str) -> dict[str, Any] | None:
    """Heuristically surface a compelling interactive visual when a student talks about a math topic."""
    low = text.lower()
    if "shear" in low:
        return build_matrix_transform_stage([[1, 1], [0, 1]], title="Horizontal Shear Matrix [[1, 1], [0, 1]]")
    if "rotation" in low or "rotate" in low:
        return build_matrix_transform_stage([[0, -1], [1, 0]], title="90° Counterclockwise Rotation")
    if "reflection" in low or "reflect" in low:
        return build_matrix_transform_stage([[1, 0], [0, -1]], title="Reflection Across the x-axis")
    if "eigenvector" in low or "eigenvalue" in low:
        return build_matrix_transform_stage(
            [[2, 1], [1, 2]],
            vectors=[[1, 1], [1, -1]],
            title="Eigenvectors of [[2, 1], [1, 2]]",
            show_eigen=True,
        )
    if "determinant" in low or "singular" in low or "area" in low:
        return build_matrix_transform_stage([[2, 1], [0, 1.5]], title="Determinant = Signed Area Scaling")
    if "projection" in low or "project" in low:
        return {
            "kind": "vectors",
            "mode": "projection",
            "title": "Orthogonal Projection",
            "subtitle": "Drag b to watch its perpendicular shadow onto a update live.",
            "vectors": [
                {"id": "a", "label": "a", "x": 4, "y": 1, "color": "#6858d6", "draggable": True},
                {"id": "b", "label": "b", "x": 2, "y": 3, "color": "#0e8a8a", "draggable": True},
            ],
        }
    if "dot product" in low or "orthogonal" in low or "perpendicular" in low:
        return {
            "kind": "vectors",
            "mode": "dot",
            "title": "Dot Product & Angle",
            "subtitle": "Drag either vector — watch a·b hit zero right at 90°!",
            "vectors": [
                {"id": "a", "label": "a", "x": 3, "y": 1, "color": "#6858d6", "draggable": True},
                {"id": "b", "label": "b", "x": 1, "y": 3, "color": "#0e8a8a", "draggable": True},
            ],
        }
    if "span" in low or "linear combination" in low or "basis" in low:
        return {
            "kind": "vectors",
            "mode": "combination",
            "title": "Linear Combinations & Span",
            "subtitle": "Slide c₁ and c₂ — or line up v₁ and v₂ to watch the span collapse!",
            "vectors": [
                {"id": "v1", "label": "v₁", "x": 2, "y": 1, "color": "#6858d6", "draggable": True},
                {"id": "v2", "label": "v₂", "x": -1, "y": 2, "color": "#0e8a8a", "draggable": True},
            ],
            "scalars": {"c1": 1.0, "c2": 1.0},
        }
    if "parabola" in low or "tangent" in low or "derivative" in low:
        return sample_curve_stage("x^2", title="y = x² and its Tangent Line", show_tangent=True, x0=1.0)
    return None


def parse_visual_spec(kind: str, spec: str = "", title: str = "") -> dict[str, Any]:
    """Forgivingly parse Qwen's simple string `spec` into a verified visual stage dict."""
    k = (kind or "vectors").strip().lower()
    s = (spec or "").strip()

    if k == "matrix_transform":
        mat = parse_matrix(s)
        mat_f = [[float(c.evalf()) for c in row] for row in mat] if mat and len(mat) == 2 and len(mat[0]) == 2 else [[2.0, 1.0], [0.0, 1.5]]
        show_eigen = "eigen" in s.lower() or "eigen" in title.lower()
        return build_matrix_transform_stage(mat_f, title=title or f"Transformation {format_matrix(mat_f)}", show_eigen=show_eigen)

    if k == "lines":
        eq = parse_equation(s)
        if eq:
            stage = build_lines_stage_from_equation(*eq)
            if title:
                stage["title"] = title
            return stage
        # Parse two lines like "y = 2x + 1; y = -x + 4"
        parts = [p.strip() for p in re.split(r"[;,\n]", s) if p.strip()]
        parsed_lines = []
        for idx, p in enumerate(parts[:2]):
            rhs_s = re.sub(r"^y\s*=\s*", "", normalize_spoken_math(p), flags=re.I)
            expr = parse_math_expr(rhs_s)
            if expr is not None:
                m = float(sp.diff(expr, X).evalf()) if X in expr.free_symbols else 0.0
                b = float(expr.subs(X, 0).evalf())
                parsed_lines.append({
                    "id": f"l{idx+1}",
                    "m": m,
                    "b": b,
                    "label": f"y = {format_expr(expr)}",
                    "color": "#6858d6" if idx == 0 else "#0e8a8a",
                    "draggable": idx == 1,
                })
        if parsed_lines:
            inter = None
            if len(parsed_lines) == 2 and abs(parsed_lines[0]["m"] - parsed_lines[1]["m"]) > 1e-6:
                xi = (parsed_lines[1]["b"] - parsed_lines[0]["b"]) / (parsed_lines[0]["m"] - parsed_lines[1]["m"])
                yi = parsed_lines[0]["m"] * xi + parsed_lines[0]["b"]
                inter = {"x": round(xi, 3), "y": round(yi, 3)}
            return {
                "kind": "lines",
                "title": title or "Linear Graph",
                "subtitle": "Drag the teal line to explore how the intersection moves.",
                "lines": parsed_lines,
                "intersection": inter,
                "bounds": {"xMin": -5, "xMax": 7, "yMin": -5, "yMax": 12},
            }
        return build_lines_stage_from_equation(3 * X + 5, sp.Integer(20), X)

    if k == "curve":
        return sample_curve_stage(s or "x^2", title=title)

    if k == "balance":
        eq = parse_equation(s)
        if eq:
            return {
                "kind": "balance",
                "title": title or "Equation Balance",
                "lhs": format_expr(eq[0]),
                "rhs": format_expr(eq[1]),
                "tilt": 0,
            }
        return {"kind": "balance", "title": title or "Equation Balance", "lhs": "3x + 5", "rhs": "20", "tilt": 0}

    if k == "matrix_calc":
        mats = re.findall(r"\[\s*\[[^\]]+\](?:\s*,\s*\[[^\]]+\])*\s*\]", s)
        parsed_mats = []
        for ms in mats[:2]:
            pm = parse_matrix(ms)
            if pm:
                parsed_mats.append([[format_expr(c) for c in row] for row in pm])
        if not parsed_mats:
            parsed_mats = [[["2", "1"], ["1", "3"]]]
        return {
            "kind": "matrix_calc",
            "title": title or "Matrix Breakdown",
            "matrices": parsed_mats,
            "operator": "×" if len(parsed_mats) == 2 else "",
            "caption": "Hover or tap cells to inspect rows and columns.",
        }

    # Default: interactive 2D vectors stage!
    vec_matches = re.findall(r"\(\s*([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)\s*\)", s)
    colors = ["#6858d6", "#0e8a8a", "#d97724"]
    labels = ["a", "b", "c"]
    vectors = [
        {"id": labels[i], "label": labels[i], "x": float(vx), "y": float(vy), "color": colors[i % len(colors)], "draggable": True}
        for i, (vx, vy) in enumerate(vec_matches[:3])
    ]
    if not vectors:
        vectors = [
            {"id": "a", "label": "a", "x": 3, "y": 2, "color": "#6858d6", "draggable": True},
            {"id": "b", "label": "b", "x": 1, "y": 2, "color": "#0e8a8a", "draggable": True},
        ]
    low = (s + " " + title).lower()
    vmode = "addition"
    if "scale" in low or "scalar" in low or "double" in low:
        vmode = "scaling"
    elif "dot" in low or "angle" in low or "ortho" in low:
        vmode = "dot"
    elif "proj" in low:
        vmode = "projection"
    elif "comb" in low or "span" in low:
        vmode = "combination"
    elif len(vectors) == 1:
        vmode = "single"
    return {
        "kind": "vectors",
        "mode": vmode,
        "title": title or "Interactive Vectors",
        "subtitle": "Drag any vector arrowhead on the grid to explore live!",
        "vectors": vectors,
        "scalar": 2.0 if vmode == "scaling" else 1.0,
        "scalars": {"c1": 1.0, "c2": 1.0},
    }


def evaluate_math_query(expression: str) -> dict[str, Any]:
    """Compute exact SymPy / NumPy truths when Qwen calls `check_math(expression)`."""
    raw = (expression or "").strip()
    low = raw.lower()
    if not raw:
        return {"ok": False, "error": "Empty expression"}

    # Determinant
    if "det" in low:
        mat = parse_matrix(raw)
        if mat:
            M = sp.Matrix(mat)
            det_val = sp.simplify(M.det())
            return {
                "ok": True,
                "result": format_expr(det_val),
                "spoken": f"determinant equals {expr_to_spoken(det_val)}",
                "detail": f"det({format_matrix(mat)}) = {format_expr(det_val)}",
            }

    # Eigenvalues / eigenvectors
    if "eigen" in low:
        mat = parse_matrix(raw)
        if mat:
            M = sp.Matrix(mat)
            eigs = M.eigenvals()
            vals = []
            for val, mult in eigs.items():
                vals.extend([sp.simplify(val)] * mult)
            result_str = ", ".join(format_expr(v) for v in vals)
            return {
                "ok": True,
                "result": result_str,
                "spoken": "eigenvalues are " + " and ".join(expr_to_spoken(v) for v in vals),
                "trace": format_expr(M.trace()),
                "det": format_expr(M.det()),
            }

    # Inverse
    if "inv" in low:
        mat = parse_matrix(raw)
        if mat:
            M = sp.Matrix(mat)
            if M.det() == 0:
                return {"ok": True, "result": "Singular (no inverse)", "spoken": "determinant is zero so this matrix has no inverse"}
            inv = M.inv()
            inv_list = inv.tolist()
            return {
                "ok": True,
                "result": format_matrix(inv_list),
                "spoken": f"inverse matrix is {format_matrix(inv_list)}",
            }

    # RREF / Rank
    if "rref" in low or "rank" in low:
        mat = parse_matrix(raw)
        if mat:
            M = sp.Matrix(mat)
            rref_m, pivots = M.rref()
            return {
                "ok": True,
                "result": format_matrix(rref_m.tolist()),
                "rank": int(M.rank()),
                "pivots": list(pivots),
                "spoken": f"rank is {number_to_words(int(M.rank()))}",
            }

    # Dot product
    if "dot" in low:
        vecs = re.findall(r"\([^)]+\)|\[[^\]]+\]", raw)
        if len(vecs) >= 2:
            v1, v2 = parse_vector(vecs[0]), parse_vector(vecs[1])
            if v1 and v2 and len(v1) == len(v2):
                dot_val = sp.simplify(sum(a * b for a, b in zip(v1, v2)))
                return {
                    "ok": True,
                    "result": format_expr(dot_val),
                    "spoken": f"dot product equals {expr_to_spoken(dot_val)}",
                }

    # Derivative
    m_diff = re.search(r"(?:diff|deriv(?:ative)?)\s*\((.+)\)", raw, re.I)
    if m_diff:
        expr = parse_math_expr(m_diff.group(1))
        if expr is not None:
            d = sp.diff(expr, X)
            return {"ok": True, "result": format_expr(d), "spoken": expr_to_spoken(d)}

    # Integral
    m_int = re.search(r"(?:integrate|integral)\s*\((.+)\)", raw, re.I)
    if m_int:
        expr = parse_math_expr(m_int.group(1))
        if expr is not None:
            integ = sp.integrate(expr, X)
            return {"ok": True, "result": format_expr(integ) + " + C", "spoken": expr_to_spoken(integ) + " plus C"}

    # Equation solving
    if "=" in raw:
        eq = parse_equation(raw)
        if eq:
            lhs, rhs, var = eq
            sols = solve_linear_equation(lhs, rhs, var)
            if sols:
                sol_str = ", ".join(f"{var} = {format_expr(s)}" for s in sols)
                return {
                    "ok": True,
                    "result": sol_str,
                    "spoken": " or ".join(f"{var} equals {expr_to_spoken(s)}" for s in sols),
                    "next_hint": next_algebra_hint(format_equation(lhs, rhs)),
                }

    # Vector arithmetic like "(3, 2) + (1, 2)"
    vec_add = re.match(r"^\s*(\([^)]+\))\s*([+-])\s*(\([^)]+\))\s*$", raw)
    if vec_add:
        v1 = parse_vector(vec_add.group(1))
        v2 = parse_vector(vec_add.group(3))
        sign = 1 if vec_add.group(2) == "+" else -1
        if v1 and v2 and len(v1) == len(v2):
            res = [sp.simplify(a + sign * b) for a, b in zip(v1, v2)]
            return {"ok": True, "result": format_vector(res), "spoken": ", ".join(expr_to_spoken(c) for c in res)}

    # General SymPy evaluation
    expr = parse_math_expr(normalize_spoken_math(raw))
    if expr is not None:
        simp = sp.simplify(expr)
        return {"ok": True, "result": format_expr(simp), "spoken": expr_to_spoken(simp)}

    return {"ok": False, "error": f"Could not evaluate '{raw}'."}
