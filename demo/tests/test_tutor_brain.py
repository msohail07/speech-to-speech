"""Comprehensive unit & integration tests for the SymPy tutor brain, curriculum, tools, and local storage."""

from __future__ import annotations

import json
import os
import tempfile
import unittest

from fastapi.testclient import TestClient
from server import app
from tutor_brain.curriculum import get_lesson_problem, list_curriculum
from tutor_brain.math_engine import (
    apply_algebra_operation,
    diagnose_equation_slip,
    evaluate_math_query,
    interpret_learner_utterance,
    normalize_spoken_math,
    parse_visual_spec,
)


class MathEngineTests(unittest.TestCase):
    def test_spoken_math_normalization(self):
        self.assertEqual(normalize_spoken_math("three x plus five equals twenty"), "3x + 5 = 20")
        self.assertEqual(normalize_spoken_math("3 ex minus two equals ten"), "3x - 2 = 10")
        self.assertEqual(normalize_spoken_math("four comma four"), "4 , 4")
        self.assertEqual(normalize_spoken_math("twenty five divided by five"), "25 / 5")
        self.assertEqual(normalize_spoken_math("one half"), "1/2")

    def test_ninety_second_demo_flow(self):
        ctx = {"mode": "guided", "current_equation": "3x + 5 = 20", "problem": {"answer_type": "equation"}}

        # Step 1: Learner says unhelpful but balanced move -> appears in learner colour with + 10 marked
        s1 = interpret_learner_utterance("Add five to both sides?", ctx)
        self.assertEqual(s1["verdict"], "valid_no_progress")
        self.assertEqual(s1["result"], "3x + 10 = 25")
        self.assertEqual(s1["mark_term"], "+ 10")
        self.assertEqual(s1["current_equation"], "3x + 5 = 20")  # stays anchored!
        self.assertEqual(s1["board_commands"][0]["author"], "learner")
        self.assertTrue(s1["board_commands"][0]["pencilled"])

        # Step 2: Learner cuts in mid-word with bare "Oh, subtract." -> resolves to 3x = 15!
        ctx["current_equation"] = s1["current_equation"]
        s2 = interpret_learner_utterance("Oh, subtract.", ctx)
        self.assertEqual(s2["verdict"], "progress")
        self.assertEqual(s2["result"], "3x = 15")
        self.assertEqual(s2["current_equation"], "3x = 15")

        # Step 3: Learner says "Divide by three." -> x = 5, solved!
        ctx["current_equation"] = s2["current_equation"]
        s3 = interpret_learner_utterance("Divide by three.", ctx)
        self.assertEqual(s3["verdict"], "solved")
        self.assertEqual(s3["result"], "x = 5")
        self.assertTrue(s3["solved"])

    def test_six_algebra_wrong_rule_diagnoses(self):
        # 1. Moved across '=' without flipping sign
        r1 = diagnose_equation_slip("3x + 5 = 20", "3x = 25")
        self.assertEqual(r1["verdict"], "wrong")
        self.assertEqual(r1["diagnosis"], "moved_without_flipping_sign")

        # 2. Did operation to one side only
        r2 = diagnose_equation_slip("3x + 5 = 20", "3x = 20")
        self.assertEqual(r2["verdict"], "wrong")
        self.assertEqual(r2["diagnosis"], "one_side_only")

        # 3. Divided one term and not the rest
        r3 = diagnose_equation_slip("2x + 4 = 10", "x + 4 = 5")
        self.assertEqual(r3["verdict"], "wrong")
        self.assertEqual(r3["diagnosis"], "divided_one_term_only")

        # 4. Multiplied bracket's first term only
        r4 = diagnose_equation_slip("2(x + 3) = 14", "2x + 3 = 14")
        self.assertEqual(r4["verdict"], "wrong")
        self.assertEqual(r4["diagnosis"], "bracket_first_term_only")

        # 5. Combined an x term with a plain number
        r5 = diagnose_equation_slip("3x + 5 = 20", "8x = 20")
        self.assertEqual(r5["verdict"], "wrong")
        self.assertEqual(r5["diagnosis"], "combined_x_and_constant")

        # 6. Right method, arithmetic slip
        r6 = diagnose_equation_slip("3x + 5 = 20", "3x = 16")
        self.assertEqual(r6["verdict"], "wrong")
        self.assertEqual(r6["diagnosis"], "arithmetic_slip")

    def test_linear_algebra_verification_and_slips(self):
        # Vector addition partial step & full answer
        vec_prob = get_lesson_problem("la_vector_addition", 1)
        p_step = interpret_learner_utterance("first component is 4", {"mode": "guided", "problem": vec_prob})
        self.assertEqual(p_step["verdict"], "progress")
        done = interpret_learner_utterance("four comma four", {"mode": "guided", "problem": vec_prob})
        self.assertTrue(done["solved"])

        # Determinant sign slip (ad + bc instead of ad - bc)
        det_prob = get_lesson_problem("la_determinant", 2)  # [[3, 1], [2, 4]] -> det = 10, ad+bc = 14
        wrong_det = interpret_learner_utterance("14", {"mode": "guided", "problem": det_prob})
        self.assertEqual(wrong_det["verdict"], "wrong")
        self.assertEqual(wrong_det["diagnosis"], "determinant_sign_slip")
        right_det = interpret_learner_utterance("10", {"mode": "guided", "problem": det_prob})
        self.assertTrue(right_det["solved"])

        # Norm forgot square root
        norm_prob = get_lesson_problem("la_norm_unit", 1)  # (3, 4) -> 5
        forgot_sqrt = interpret_learner_utterance("25", {"mode": "guided", "problem": norm_prob})
        self.assertEqual(forgot_sqrt["diagnosis"], "forgot_sqrt_norm")

        # Eigenvalues partial & full
        eig_prob = get_lesson_problem("la_eigen_find", 3)  # [[2,1],[1,2]] -> 3, 1
        partial = interpret_learner_utterance("3", {"mode": "guided", "problem": eig_prob})
        self.assertEqual(partial["verdict"], "progress")
        full = interpret_learner_utterance("3 and 1", {"mode": "guided", "problem": eig_prob})
        self.assertTrue(full["solved"])

    def test_repair_and_thinking_fragments(self):
        ctx = {"mode": "guided", "current_equation": "3x + 5 = 20", "problem": {"answer_type": "equation"}}
        self.assertEqual(interpret_learner_utterance("um...", ctx)["kind"], "thinking")
        rep = interpret_learner_utterance("no, wait", ctx)
        self.assertEqual(rep["kind"], "repair")
        self.assertEqual(rep["board_commands"][0]["cmd"], "undo_learner_line")

    def test_bring_your_own_problem_and_explore(self):
        res = interpret_learner_utterance("Help me solve four x minus two equals ten", {"mode": "explore"})
        self.assertEqual(res["kind"], "new_problem")
        self.assertEqual(res["current_equation"], "4x − 2 = 10")
        self.assertEqual(res["board_commands"][1]["stage"]["kind"], "lines")

        mat = interpret_learner_utterance("[[2, 1], [0, 3]]", {"mode": "explore"})
        self.assertEqual(mat["kind"], "matrix")
        self.assertEqual(mat["board_commands"][1]["stage"]["det"], 6.0)

    def test_evaluate_math_query_and_visual_specs(self):
        self.assertEqual(evaluate_math_query("det([[3,1],[2,4]])")["result"], "10")
        self.assertEqual(evaluate_math_query("diff(x^3 - 3x)")["result"], "3x^2 − 3")
        vis = parse_visual_spec("matrix_transform", "[[2, 1], [1, 2]] eigen", "Eigenvectors")
        self.assertEqual(vis["kind"], "matrix_transform")
        self.assertEqual(vis["det"], 3.0)
        self.assertTrue(vis["showEigen"])
        self.assertEqual(len(vis["eigenvectors"]), 2)

    def test_entire_curriculum_all_levels(self):
        subjects = list_curriculum()
        self.assertEqual([s["id"] for s in subjects], ["linear_algebra", "algebra", "calculus"])
        la_lessons = [l for u in subjects[0]["units"] for l in u["lessons"]]
        self.assertEqual(len(la_lessons), 24)
        for subj in subjects:
            for unit in subj["units"]:
                for les in unit["lessons"]:
                    for lvl in range(1, 6):
                        prob = get_lesson_problem(les["id"], lvl)
                        self.assertEqual(prob["level"], lvl)
                        self.assertEqual(prob["solo"], lvl == 5)
                        self.assertIn("stage", prob)


class TutorApiTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.prev_db = os.environ.get("ORBIT_TUTOR_DB")
        os.environ["ORBIT_TUTOR_DB"] = os.path.join(self.tmp.name, "test_progress.sqlite3")
        self.client = TestClient(app)

    def tearDown(self):
        if self.prev_db is None:
            os.environ.pop("ORBIT_TUTOR_DB", None)
        else:
            os.environ["ORBIT_TUTOR_DB"] = self.prev_db
        self.tmp.cleanup()

    def test_curriculum_problem_step_progress_and_recap(self):
        r = self.client.get("/api/tutor/curriculum")
        self.assertEqual(r.status_code, 200)
        data = r.json()
        self.assertEqual(len(data["subjects"]), 3)
        self.assertEqual(len(data["levels"]), 5)

        prob_resp = self.client.post("/api/tutor/problem", json={"lesson_id": "alg_two_step", "level": 5})
        self.assertEqual(prob_resp.status_code, 200)
        prob = prob_resp.json()["problem"]
        self.assertTrue(prob["solo"])

        # Trigger a slip first to test slip logging
        slip_resp = self.client.post(
            "/api/tutor/interpret-step",
            json={
                "utterance": "3x = 2",
                "mode": "guided",
                "lesson_id": "alg_two_step",
                "level": 5,
                "current_equation": prob["current_equation"],
                "problem": prob,
                "hints_used": 0,
            },
        )
        self.assertEqual(slip_resp.status_code, 200)
        self.assertEqual(slip_resp.json()["verdict"], "wrong")

        # Solve cleanly with zero hints -> earns solo star!
        sol_resp = self.client.post(
            "/api/tutor/interpret-step",
            json={
                "utterance": f"x = {prob['answer']}",
                "mode": "guided",
                "lesson_id": "alg_two_step",
                "level": 5,
                "current_equation": prob["current_equation"],
                "problem": prob,
                "hints_used": 0,
            },
        )
        self.assertEqual(sol_resp.status_code, 200)
        sol_data = sol_resp.json()
        self.assertTrue(sol_data["solved"])
        self.assertEqual(sol_data["progress"]["total_stars"], 1)
        self.assertEqual(sol_data["progress"]["solo_count"], 1)

        recap = self.client.get("/api/tutor/recap").json()
        self.assertEqual(recap["total_stars"], 1)
        self.assertEqual(recap["solo_count"], 1)
        self.assertIsNotNone(recap["top_slip"])

    def test_hint_ladder_and_qwen_tools(self):
        h2 = self.client.post(
            "/api/tutor/hint",
            json={"rung": 2, "current_equation": "3x + 5 = 20", "problem": {"answer_type": "equation"}},
        ).json()
        self.assertEqual(h2["name"], "Point")
        self.assertEqual(h2["board_commands"][0]["cmd"], "mark")
        self.assertEqual(h2["board_commands"][0]["term"], "+ 5")

        h4 = self.client.post(
            "/api/tutor/hint",
            json={"rung": 4, "current_equation": "3x + 5 = 20", "problem": {"answer_type": "equation"}},
        ).json()
        self.assertEqual(h4["current_equation"], "3x = 15")

        tool_resp = self.client.post(
            "/api/tutor/tool",
            json={"name": "board_visual", "arguments": {"kind": "matrix_transform", "spec": "[[2,1],[0,1.5]]", "title": "Shear"}},
        ).json()
        out = json.loads(tool_resp["output"])
        self.assertTrue(out["ok"])
        self.assertEqual(out["det"], 3.0)
        self.assertEqual(tool_resp["board_commands"][0]["cmd"], "visual")


if __name__ == "__main__":
    unittest.main()
