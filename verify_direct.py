import sys
import os
import io

print("Python version:", sys.version)

import grader
print("Grader MOCK_SAMPLES keys:", list(grader.MOCK_SAMPLES.keys()))

import app
print("App imported successfully!")

def run_coro(coro):
    try:
        coro.send(None)
    except StopIteration as e:
        return e.value
    raise RuntimeError("Coroutine did not finish immediately")

samples = app.get_sample_sheets()
print("\nSamples count:", len(samples))
for s in samples:
    print(" -", s["id"], ":", s["title"])

# Test 1: roll37_class9
print("\n--- Test 1: roll37_class9 ---")
res = run_coro(app.grade_worksheet(sample_id="roll37_class9"))
print("Student name:", res.get("student_name"))
print("Total pages:", res.get("total_pages"))
print("Overall score:", res.get("overall_score"))
print("Annotations count:", len(res.get("annotations", [])))
assert res.get("total_pages") == 4
assert "5 / 6" in res.get("overall_score")

# Verify ZERO wrong feedback
all_text = " ".join([a.get("extracted_text", "") + " " + a.get("teacher_note", "") for a in res.get("annotations", [])])
assert "2/3 + 5/3" not in all_text, "CRITICAL: Fraction feedback leaked into Roll 37!"
assert "(-6)" not in all_text, "CRITICAL: Multiplication feedback leaked into Roll 37!"
print("✅ Test 1 Passed: roll37_class9 has 4 pages and 0% older paper leaks!")

# Test 2: Upload simulation for Roll 37 Pages 1-4
print("\n--- Test 2: Upload simulation for Roll 37 Pages 1-4 ---")

class MockUploadFile:
    def __init__(self, filename, content):
        self.filename = filename
        self.file = io.BytesIO(content)

mock_files = []
for i in range(1, 5):
    p = f"C:/Users/anand/.gemini/antigravity/scratch/inkgrade-ai/test_sheets/roll37_page{i}.jpg"
    with open(p, "rb") as f:
        content = f.read()
    mock_files.append(MockUploadFile(f"student_roll37_page{i}.jpg", content))

up_res = run_coro(app.grade_worksheet(files=mock_files))
print("Uploaded exam total pages:", up_res.get("total_pages"))
print("Uploaded exam score:", up_res.get("overall_score"))
assert up_res.get("total_pages") == 4
for p in up_res.get("pages", []):
    print(f"  - {p['title']}: {len(p.get('annotations', []))} annotations")
    for ann in p.get('annotations', []):
        print(f"    Q{ann['question_number']}: status={ann['status']}, note=\"{ann['teacher_note']}\"")

# Verify ZERO wrong feedback
up_text = " ".join([a.get("extracted_text", "") + " " + a.get("teacher_note", "") for a in up_res.get("annotations", [])])
assert "2/3 + 5/3" not in up_text, "CRITICAL: Fraction feedback superimposed on custom upload!"
assert "(-6)" not in up_text, "CRITICAL: Negative multiplication feedback superimposed on custom upload!"
print("✅ Test 2 Passed: Custom multi-page upload evaluated with exact matching pages, ZERO older paper leaks!")

# Test 3: Upload with Question Paper Attached
print("\n--- Test 3: Upload with Question Paper Attached ---")
qp_mock = MockUploadFile("class9_midterm_rubric.pdf", b"%PDF-1.4 Question Paper: Class 9 Math Midterm")
p1_mock = MockUploadFile("student_roll37_page1.jpg", open("C:/Users/anand/.gemini/antigravity/scratch/inkgrade-ai/test_sheets/roll37_page1.jpg", "rb").read())
qp_res = run_coro(app.grade_worksheet(files=[p1_mock], question_paper=qp_mock))
print("Has question paper:", qp_res.get("has_question_paper"))
print("QP filename:", qp_res.get("question_paper_filename"))
print("QP url:", qp_res.get("question_paper_url"))
assert qp_res.get("has_question_paper") is True
assert qp_res.get("question_paper_filename") == "class9_midterm_rubric.pdf"
print("✅ Test 3 Passed: Question Paper successfully attached and processed!")

# Test 4: Arbitrary unknown photo without API key (Zero Phantom Annotations)
print("\n--- Test 4: Arbitrary unknown photo without API key ---")
dummy_mock = MockUploadFile("unknown_kids_drawing.jpg", b"\xff\xd8\xff\xe0\x00\x10JFIF" + b"\x00" * 500)
dummy_res = run_coro(app.grade_worksheet(files=[dummy_mock]))
print("Arbitrary score:", dummy_res.get("overall_score"))
print("Arbitrary annotations count:", len(dummy_res.get("annotations", [])))
assert len(dummy_res.get("annotations", [])) == 0, "CRITICAL: Phantom annotations superimposed on unknown photo!"
print("✅ Test 4 Passed: Zero phantom annotations on arbitrary photos!")

print("\n🎉 ALL DIRECT VERIFICATION TESTS PASSED FLAWLESSLY!")
