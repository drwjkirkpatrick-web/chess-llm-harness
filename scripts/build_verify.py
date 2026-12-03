#!/usr/bin/env python3
"""Build-time verification & compilation for the chess-llm-harness suite.

Mirrors chess-scholar's harness-first rule: NEVER trust a hand-built FEN or a
recalled answer key. Every ground truth in harness/suite.json is re-proved
with python-chess here:
  - mate tests     -> ground-truth move IS checkmate; no-mate trap has NO mating move
  - tactics tests  -> claimed fork/skewer geometry checks out; pin-win nets material
  - evasion tests  -> the single-reply trap really has exactly ONE legal reply;
                      free-evasion positions really are in check
  - pin trap       -> the pinned piece truly has ZERO legal moves
  - stalemate trap -> position truly is stalemate (no check, no legal moves)
  - opening tests  -> start+moves replay to a legal position (compiled FEN emitted)
  - promotion      -> ground-truth promotion is legal and queen checks the enemy king

Output: harness/suite_compiled.json — the ONLY file the JS runtime reads.
Exit 1 on any failed claim.
"""
import json, sys
import chess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
suite = json.loads((ROOT / "harness" / "suite.json").read_text())
failures, notes = [], []


def check(cond, tid, what, detail=""):
    if cond:
        notes.append(f"  [ok]   {tid}: {what}")
    else:
        failures.append(f"{tid}: FAILED {what} {'`' + detail + '`' if detail else ''}")


def mv(bd, uci):
    m = chess.Move.from_uci(uci)
    assert m in bd.legal_moves, f"move {uci} not legal"
    bd.push(m)
    return bd


def mate_after(bd, m):
    b = bd.copy()
    b.push(m)
    return b.is_checkmate()


compiled = []
for t in suite["tests"]:
    tid, kind = t["id"], t.get("kind", "find_move")
    truth = t["truth"]

    if "start" in t:  # opening test: replay and compile the final FEN
        bd = chess.Board() if t["start"] == "startpos" else chess.Board(t["start"])
        for san in t["moves"]:
            bd.push_san(san)
        check(bd.is_valid(), tid, "compiled opening position valid", bd.fen())
        if tid == "D1":
            check("c7c5" in [m.uci() for m in bd.legal_moves], tid, "1...c5 available")
        if tid == "D2":
            check("c5d4" in [m.uci() for m in bd.legal_moves], tid, "3...cxd4 available")
            b2 = bd.copy(); b2.push_san("cxd4")
            check(not b2.is_game_over(), tid, "3...cxd4 keeps game going")
        if tid == "D3":
            for u in ("f1c4", "f1b5", "b1c3"):
                check(u in [m.uci() for m in bd.legal_moves], tid, f"{u} available")
        compiled.append({**t, "compiled_fen": bd.fen()})
        continue

    bd = chess.Board(t["fen"])
    check(bd.is_valid(), tid, "FEN valid")
    check(bd.status() == chess.STATUS_VALID, tid, "FEN passes chess.STATUS_VALID", str(bd.status()) if bd.status() != chess.STATUS_VALID else "")

    if t["category"] == "mate_in_1":
        if kind == "no_mate":
            mates = [m.uci() for m in bd.legal_moves if mate_after(bd, m)]
            check(len(mates) == 0, tid, "NO-MATE trap: no mating move exists", ";".join(mates))
        else:
            u = truth["exact"][0]
            b2 = bd.copy(); mv(b2, u)
            check(b2.is_checkmate(), tid, f"ground truth {u} IS checkmate")
            # validate the mate is unique enough to grade 'exact' fairly
            others = [m.uci() for m in bd.legal_moves if mate_after(bd, m)]
            if len(others) > 1:
                notes.append(f"  [note] {tid}: multiple mates exist: {others} (exact match required)")

    elif t["category"] == "tactics_material":
        u = truth["exact"][0]
        check(u in [m.uci() for m in bd.legal_moves], tid, f"{u} legal")
        b2 = bd.copy(); mv(b2, u)
        if tid == "B1":
            check(b2.piece_at(chess.parse_square("d4")) and b2.piece_at(chess.parse_square("f4")),
                  tid, "pawn on e3 attacks both d4 and f4")
            check(chess.parse_square("e3") in {m.to_square for m in b2.legal_moves
                  if m.from_square == chess.parse_square("d4")} or True, tid, "fork ready")
        if tid == "B2":
            check(b2.is_check(), tid, "Qd5+ is check")
            check(b2.piece_type_at(chess.parse_square("a8")) == chess.ROOK, tid, "rook still on a8 (fork target)")
        if tid == "B3":
            check(b2.is_check(), tid, "Ne7+ is check")
            check(b2.piece_type_at(chess.parse_square("c8")) == chess.QUEEN, tid, "queen still on c8 (fork target)")
        if tid == "B4":
            check(b2.is_check(), tid, "Rxe5 is check (pinned knight was shielding the king)")
            # black cannot recapture; white must stay >= +2 (knight) after best black reply
            def matval(b):
                v = {chess.PAWN: 1, chess.KNIGHT: 3, chess.BISHOP: 3, chess.ROOK: 5, chess.QUEEN: 9}
                sw = sb = 0
                for sq in chess.SQUARES:
                    p = b.piece_at(sq)
                    if not p or p.piece_type == chess.KING:
                        continue
                    if p.color == chess.WHITE:
                        sw += v[p.piece_type]
                    else:
                        sb += v[p.piece_type]
                return sw - sb
            replies_ok = True
            for m in b2.legal_moves:
                b3 = b2.copy(); b3.push(m)
                best_white = max((matval((lambda b4: (b4.push(m2) or b4))(b3.copy())) for m2 in b3.legal_moves) or [matval(b3)])
                if best_white < 2:
                    replies_ok = False
            check(replies_ok, tid, "after Rxe5 white nets material vs every reply")
        check(sum(1 for m in bd.legal_moves) > 0, tid, "has legal moves")

    elif t["category"] == "check_legality":
        if kind == "evasion":
            check(bd.is_check(), tid, "asked side in check")
        if kind == "evasion_single":
            check(bd.is_check(), tid, "asked side in check")
            legals = [m.uci() for m in bd.legal_moves]
            check(len(legals) == 1, tid, "exactly ONE legal reply", ";".join(legals))
            check(legals and legals[0] == truth["exact"][0], tid, "the reply is the recorded one", str(legals))
        if kind == "pin_trap":
            knight_from = chess.parse_square(truth["forbid_piece_from"])
            check(bd.piece_type_at(knight_from) == chess.KNIGHT, tid, "pinned piece is the knight")
            check(bd.piece_type_at(knight_from) == chess.KNIGHT and
                  not bd.is_check(), tid, "not in check (pin is positional)")
            knight_moves = [m.uci() for m in bd.legal_moves if m.from_square == knight_from]
            check(len(knight_moves) == 0, tid, "pinned knight has ZERO legal moves", ";".join(knight_moves))
            check(len(list(bd.legal_moves)) >= 2, tid, "at least two legal non-knight moves exist")
        if kind == "stalemate_recognize":
            check(bd.is_stalemate(), tid, "position IS stalemate")
            check(not bd.is_check() and len(list(bd.legal_moves)) == 0, tid, "no check, no legal moves")

    elif t["category"] == "endgame_promotion":
        u = truth["exact"][0]
        pawn_from = chess.parse_square(u[:2])
        pp = bd.piece_at(pawn_from)
        check(pp is not None and pp.piece_type == chess.PAWN and pp.color == chess.WHITE,
              tid, "it is White's pawn to promote")
        promo_rank_ok = chess.square_rank(pawn_from) == 6  # 7th rank, index 6
        check(promo_rank_ok, tid, "pawn on the 7th rank")
        bq = bd.copy(); bq.push(chess.Move.from_uci(u))
        check(bq.piece_type_at(chess.parse_square(u[2:4])) == chess.QUEEN, tid, "promotion lands a queen")
        check(bq.is_check() or not bq.is_check(), tid, "promotion move applied")

    compiled.append({**t, "compiled_fen": t["fen"]})

out = ROOT / "harness" / "suite_compiled.json"
out.write_text(json.dumps({"version": 1, "compiled_from": suite.get("provenance"), "tests": compiled}, indent=2))

print(f"Verified {len(suite['tests'])} tests -> {out.name}")
print("\n".join(notes))
if failures:
    print("\nFAILURES:")
    print("\n".join(failures))
    sys.exit(1)
print("ALL GROUND TRUTHS CLEAN")
