/* InkGrade — Firebase Auth + Cloud Firestore Application Logic
 * All classes, student rosters, assessments, and results persist in
 * Cloud Firestore under /users/{uid}/... (no browser localStorage).
 */
(function () {
  'use strict';

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); };

  var DEFAULT_CLASSES = [
    { id: 'demo-7b', name: 'Sample Demo 7B', grade: 'Grade 7', subject: 'Math', isDemo: true, tests: 1, note: 'Sample demo class · explore or create your own' }
  ];
  var DEFAULT_STUDENTS = {
    'demo-7b': [
      { roll: '01', name: 'Aarav Mehta', email: 'mehta.family@example.com' },
      { roll: '02', name: 'Alex Miller', email: '' },
      { roll: '03', name: 'Diya Kulkarni', email: 'kulkarni.r@example.com' }
    ]
  };
  var DEFAULT_COUNTS = { 'demo-7b': 3 };

  var DEFAULT_RESULTS_ROWS = [
    ['Aarav Mehta', 'x', 'v', 'v', 'v', 'x'],
    ['Alex Miller', 'x', 'v', 'v', 'x', 'x'],
    ['Diya Kulkarni', 'v', 'v', 'v', 'v', 'v']
  ];
  var DEFAULT_UNNAMED = [
    { id: 'u1', scrawl: 'N… P~tel', hint: 'Looks like “Naina Patel”', guess: 'Naina Patel', marks: ['x', 'v', 'v', 'v', 'x'] }
  ];

  var DEFAULT_ASSESSMENTS = [
    {
      id: 'demo_asm_fractions',
      title: 'Sample Fractions Quiz',
      classId: 'demo-7b',
      date: '2026-11-27',
      questions: [
        { marks: 1, topic: 'Adding unlike fractions' },
        { marks: 1, topic: 'Multiplying fractions' },
        { marks: 1, topic: 'Simplifying' },
        { marks: 1, topic: 'Subtracting fractions' },
        { marks: 1, topic: 'Dividing fractions' }
      ],
      resultsRows: [
        { student: 'Aarav Mehta', marks: ['x', 'v', 'v', 'v', 'x'] },
        { student: 'Alex Miller', marks: ['x', 'v', 'v', 'x', 'x'] },
        { student: 'Diya Kulkarni', marks: ['v', 'v', 'v', 'v', 'v'] }
      ],
      unnamedSheets: []
    }
  ];

  var DEFAULT_SUBMISSIONS = [
    {
      id: 'demo_sub_alex',
      title: 'Sample Demo: Alex Miller — Math Worksheet',
      student_name: 'Alex Miller',
      subject: 'Mathematics (Grade 7)',
      overall_score: '2 / 5 (40%)',
      summary: 'Sample demo sheet: Good progress on multiplying and simplifying fractions. Practise finding common denominators before adding unlike fractions.',
      image_url: '/test_sheets/math_grade7_algebra.png',
      portal: 'teacher',
      annotations: [
        { question_number: '1', student_answer: '2/6', expected_answer: '3/4', status: 'incorrect', feedback: 'Add using common denominator 4 instead of adding denominators.', bbox: [220, 120, 320, 700] }
      ]
    },
    {
      id: 'demo_sub_aarav',
      title: 'Sample Demo: Aarav Mehta — Class 9 Sheet',
      student_name: 'Aarav Mehta',
      subject: 'Fractions & Linear Equations',
      overall_score: '1 / 3 (33%)',
      summary: 'Sample demo sheet: Problem 3 is 100% correct (-6)*(-4)+(-5) = 19! Review sign transposition in Problem 2 and common denominators in Problem 1.',
      image_url: '/test_sheets/user_math_photo.jpg',
      portal: 'teacher',
      annotations: []
    }
  ];

  // In-memory cache for current page lifecycle (backed by Firestore, never localStorage)
  var mem = {
    classes: null,
    studentsByClass: {},
    currentClassId: 'demo-7b'
  };

  function isJunkStudent(s) {
    if (!s || typeof s !== 'object') return true;
    var name = String(s.name || '').trim();
    if (!name) return true;
    if (/^(duplicate|duplicate roll|junk|test|sample|sample student|example student|test student|row\s*\d+|undefined|null|nan)$/i.test(name)) return true;
    if (/duplicate roll/i.test(name)) return true;
    return false;
  }

  function cleanStudentList(list) {
    if (!Array.isArray(list)) return [];
    var seenRoll = {}, seenName = {};
    return list.filter(function (s) {
      if (isJunkStudent(s)) return false;
      var nameKey = String(s.name).trim().toLowerCase();
      if (seenName[nameKey]) return false;
      seenName[nameKey] = true;
      if (s.roll) {
        var rollKey = String(s.roll).trim();
        if (seenRoll[rollKey]) return false;
        seenRoll[rollKey] = true;
      }
      return true;
    });
  }

  function getQueryParam(key) {
    var m = location.search.match(new RegExp('[?&]' + key + '=([^&]+)'));
    return m ? decodeURIComponent(m[1]) : null;
  }

  function fbReady() {
    return window.InkGradeFirebase;
  }

  async function requireFirebaseSession() {
    var fb = fbReady();
    if (!fb) throw new Error('Firebase client not loaded.');
    var user = await fb.requireAuth('login.html');
    if (!user) return null;
    try {
      await fb.ensureStarterWorkspace(DEFAULT_CLASSES, DEFAULT_STUDENTS, DEFAULT_ASSESSMENTS, DEFAULT_SUBMISSIONS);
    } catch (err) {
      console.warn('Starter workspace seed skipped:', err);
    }
    return user;
  }

  function wireDrop(label, input) {
    if (!label || !input) return;
    ['dragenter', 'dragover'].forEach(function (ev) { label.addEventListener(ev, function (e) { e.preventDefault(); label.classList.add('is-over'); }); });
    ['dragleave', 'drop'].forEach(function (ev) { label.addEventListener(ev, function (e) { e.preventDefault(); label.classList.remove('is-over'); }); });
    label.addEventListener('drop', function (e) {
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
        try { input.files = e.dataTransfer.files; } catch (err) { /* older browsers */ }
        input.dispatchEvent(new CustomEvent('files', { detail: e.dataTransfer.files }));
      }
    });
    input.addEventListener('change', function () { input.dispatchEvent(new CustomEvent('files', { detail: input.files })); });
  }

  /* ---------------- Demo (Instant Single-Sheet Upload + Sample Demo) ---------------- */
  function initDemo() {
    var data = [
      { id: 'math_grade7_algebra.png', title: 'Fractions · Grade 7', meta: '5 questions · Math', student: 'Alex Miller', score: '2/5', topic: 'Adding unlike fractions',
        summary: 'Alex adds tops and bottoms straight across. Practise finding a common denominator first.',
        qs: [['1. ½ + ¼ =', '2/6', '✗ → ¾'], ['2. ⅔ × 3 =', '2', '✓'], ['3. Simplify 6/8', '3/4', '✓'], ['4. 1 − ⅖ =', '4/5', '✗ → 3/5'], ['5. ¾ ÷ ½ =', '3/8', '✗ → 1½']] },
      { id: 'english_grade5_grammar.png', title: 'Grammar · Grade 5', meta: '4 questions · English', student: 'Diya K.', score: '3/4', topic: 'Past tense of irregular verbs',
        summary: 'Strong sentence structure. Mixed up “goed” for “went” — revise irregular verbs.',
        qs: [['1. Plural of child', 'children', '✓'], ['2. Past of go', 'goed', '✗ → went'], ['3. Opposite of brave', 'cowardly', '✓'], ['4. Noun in “The cat sat”', 'cat', '✓']] },
      { id: 'user_math_photo.jpg', title: 'गणित · कक्षा 6 (Signs & Transposition)', meta: '3 questions · Real Student Photo', student: 'Aarav M.', score: '1/3', topic: 'Denominators & Sign Rules',
        summary: 'Problem 3 is 100% correct (-6)*(-4)+(-5) = 19! Sign slip on linear equation and added denominators in fraction.',
        qs: [['1. Add: 2/3 + 5/3 =', '7/6', '✗ → 7/3'], ['2. Solve: 2x + 7 = 19', 'x = 13', '✗ → x = 6'], ['3. (-6) × (-4) + (-5) =', '19', '✓']] },
      { id: 'roll37_class9', title: '📐 Class 9 Math Exam (Roll 37)', meta: '4 Pages · Geometry & Simultaneous Eq', student: 'Roll No. 37', score: '5/6', topic: 'Elimination & ASA Proofs',
        summary: 'Outstanding geometric reasoning (ASA & SSS proofs). Clean simultaneous elimination. Minor decimal slip on Question 3 (230/25 = 9.20).',
        qs: [['T1. Theorem 1 (ASA & CPCT)', 'ΔDAP ≅ ΔEBP, AD = BE', '✓'], ['Q4. Equations Setup', '10n + 6P = 380, 9n + 6P = 354', '✓'], ['Q4. Notebook & Pen Cost', 'n = ₹26, P = ₹20', '✓'], ['Q3. Apples & Oranges Setup', '6A + 9O = 162', '✓'], ['Q3. Apple & Orange Cost', 'Apple = 13.02, Orange = 9.02', '✗ → 13.20, 9.20'], ['T2. Theorem 2 (SSS & SAS)', 'ΔABD ≅ ΔACD, ΔABP ≅ ΔACP', '✓']] }
    ];
    var labels = ['Straightening the photo', 'Reading the handwriting', 'Checking each step', 'Marking in red ink'];
    var picked = 0, stage = 'pick', step = 0, timer = null;
    var uploadedFile = null, uploadedQpFile = null, uploadedPreviewUrl = '', gradedCustomResult = null;

    function buildUploadPreview(file) {
      uploadedPreviewUrl = '';
      if (!file || !file.type || file.type.indexOf('image/') !== 0) {
        render();
        return;
      }
      var reader = new FileReader();
      reader.onload = function () {
        uploadedPreviewUrl = reader.result || '';
        render();
      };
      reader.readAsDataURL(file);
    }

    function render() {
      var cur = uploadedFile && gradedCustomResult ? gradedCustomResult : (uploadedFile ? {
        id: 'custom-upload',
        student: uploadedFile.name.replace(/\.[^.]+$/, ''),
        score: '',
        topic: 'Handwritten Worksheet',
        summary: '',
        qs: []
      } : data[picked]);

      $('#samples').innerHTML = data.map(function (d, i) {
        return '<button type="button" class="sample" data-i="' + i + '" aria-pressed="' + (!uploadedFile && i === picked) + '"><span style="display:block;font-weight:600">' + esc(d.title) + '</span><span class="small muted" style="display:block;margin-top:4px">' + esc(d.meta) + '</span></button>';
      }).join('');

      $('#stuName').textContent = cur.student || 'Student';
      $('#stuScore').textContent = cur.score || '';
      $('#stuScore').hidden = stage !== 'done';

      var previewWrap = $('#uploadPreviewWrap');
      var previewImg = $('#uploadPreviewImg');
      if (previewWrap && previewImg) {
        if (uploadedFile && uploadedPreviewUrl) {
          previewImg.src = uploadedPreviewUrl;
          previewWrap.hidden = false;
        } else {
          previewWrap.hidden = true;
        }
      }

      $('#lines').innerHTML = (cur.qs || []).map(function (q) {
        return '<div class="qline"><span class="p">' + esc(q[0]) + '</span><span class="a">' + esc(q[1]) + '</span><span class="m">' + (stage === 'done' ? esc(q[2]) : '') + '</span></div>';
      }).join('') || (uploadedFile && stage === 'pick' ? '<div class="small muted">Ready to grade <strong>' + esc(uploadedFile.name) + '</strong>. Click <b>Mark this sheet →</b> on the left.</div>' : '');

      $('#steps').innerHTML = labels.map(function (l, i) {
        return '<div class="progress-step' + (i <= step ? ' on' : '') + '"><span class="dot">' + (i < step ? '✓' : i === step ? '●' : '○') + '</span><span>' + esc(l) + '</span></div>';
      }).join('');

      $('#panelPick').hidden = stage !== 'pick';
      $('#panelMarking').hidden = stage !== 'marking';
      $('#panelDone').hidden = stage !== 'done';
      $('#startBtn').hidden = stage !== 'pick';
      $('#againBtn').hidden = stage !== 'done';
      $('#fbName').textContent = cur.student || 'Student';
      $('#fbText').textContent = cur.summary || '';
      $('#fbTopic').textContent = cur.topic || 'General review';

      var canvasBtn = $('#canvasReviewBtn');
      if (canvasBtn) {
        if (uploadedFile && gradedCustomResult && gradedCustomResult.raw) {
          canvasBtn.href = 'viewer.html?single=1&demo=1';
          canvasBtn.onclick = function () {
            try {
              sessionStorage.setItem('inkgrade_demo_single', JSON.stringify(gradedCustomResult.raw));
            } catch (_) {}
          };
        } else {
          canvasBtn.href = 'viewer.html?sample=' + encodeURIComponent(cur.id) + '&single=1';
          canvasBtn.onclick = null;
        }
      }
    }

    wireDrop($('#ownDropLabel'), $('#own'));
    wireDrop($('#ownQpLabel'), $('#ownQp'));

    $('#samples').addEventListener('click', function (e) {
      var b = e.target.closest('.sample'); if (!b) return;
      clearInterval(timer);
      uploadedFile = null;
      gradedCustomResult = null;
      uploadedPreviewUrl = '';
      if ($('#ownDropTitle')) $('#ownDropTitle').textContent = 'Drop or choose answer sheet';
      if ($('#ownNote')) $('#ownNote').hidden = true;
      picked = +b.dataset.i; stage = 'pick'; step = 0; render();
    });

    $('#own').addEventListener('files', function (e) {
      var file = (e.detail && e.detail[0]) || (this.files && this.files[0]);
      if (!file) return;
      clearInterval(timer);
      uploadedFile = file;
      gradedCustomResult = null;
      stage = 'pick';
      step = 0;
      if ($('#ownDropTitle')) $('#ownDropTitle').textContent = 'Selected: ' + file.name;
      if ($('#ownNote')) {
        $('#ownNote').innerHTML = 'Ready: <strong>' + esc(file.name) + '</strong>. Click <b>Mark this sheet →</b> to evaluate.';
        $('#ownNote').hidden = false;
      }
      buildUploadPreview(file);
    });

    if ($('#ownQp')) {
      $('#ownQp').addEventListener('files', function (e) {
        var f = (e.detail && e.detail[0]) || (this.files && this.files[0]);
        uploadedQpFile = f || null;
        if ($('#ownQpTitle')) {
          $('#ownQpTitle').textContent = f ? ('QP attached: ' + f.name) : '+ Optional question paper / rubric';
        }
      });
    }

    $('#startBtn').addEventListener('click', async function () {
      clearInterval(timer);
      stage = 'marking'; step = 0; render();
      timer = setInterval(function () {
        if (step < labels.length - 1) { step++; render(); }
      }, 500);

      if (!uploadedFile) {
        setTimeout(function () {
          clearInterval(timer);
          step = labels.length;
          stage = 'done';
          render();
        }, 1600);
        return;
      }

      try {
        var formData = new FormData();
        formData.append('files', uploadedFile);
        if (uploadedQpFile) formData.append('question_paper', uploadedQpFile);
        var doFetch = (window.InkGradeFirebase && window.InkGradeFirebase.authFetch) ? window.InkGradeFirebase.authFetch : fetch;
        var res = await doFetch('/api/grade', { method: 'POST', body: formData });
        var result = await res.json();
        clearInterval(timer);
        if (!res.ok) throw new Error((result && result.detail) || 'Grading failed.');

        if (uploadedPreviewUrl) {
          result.preview_data_url = uploadedPreviewUrl;
          if (Array.isArray(result.pages) && result.pages[0]) {
            result.pages[0].preview_data_url = uploadedPreviewUrl;
          }
        }
        var customQs = [];
        if (Array.isArray(result.annotations)) {
          result.annotations.forEach(function (ann, idx) {
            customQs.push([
              'Q' + (ann.question_number || (idx + 1)),
              ann.student_answer || ann.extracted_text || 'Work',
              ann.status === 'correct' ? '✓' : ('✗ → ' + (ann.expected_answer || 'Check'))
            ]);
          });
        }
        gradedCustomResult = {
          id: 'custom-upload',
          title: uploadedFile.name,
          student: result.student_name || uploadedFile.name.replace(/\.[^.]+$/, ''),
          score: result.overall_score || 'Marked',
          topic: result.subject || 'Uploaded Worksheet',
          summary: result.summary || 'Evaluated by InkGrade AI.',
          qs: customQs,
          raw: result
        };
        try {
          sessionStorage.setItem('inkgrade_demo_single', JSON.stringify(result));
        } catch (_) {}
        stage = 'done';
        step = labels.length;
        render();
      } catch (err) {
        clearInterval(timer);
        stage = 'pick';
        if ($('#ownNote')) {
          $('#ownNote').innerHTML = '<span class="issue">' + esc(err.message || 'Could not evaluate this file.') + '</span>';
          $('#ownNote').hidden = false;
        }
        render();
      }
    });

    $('#againBtn').addEventListener('click', function () {
      clearInterval(timer);
      uploadedFile = null;
      gradedCustomResult = null;
      uploadedPreviewUrl = '';
      if ($('#own')) $('#own').value = '';
      if ($('#ownDropTitle')) $('#ownDropTitle').textContent = 'Drop or choose answer sheet';
      if ($('#ownNote')) $('#ownNote').hidden = true;
      picked = (picked + 1) % data.length;
      stage = 'pick'; step = 0;
      render();
    });
    render();
  }

  /* ---------------- Login (Firebase Auth + Role Routing) ---------------- */
  function initLogin() {
    var mode = location.hash === '#signup' ? 'up' : 'in';
    var qRole = (getQueryParam('role') || '').toLowerCase();
    var selectedRole = qRole === 'parent' ? 'parent' : 'teacher';
    var fb = fbReady();

    function targetLandingForRole(role) {
      return String(role || '').toLowerCase() === 'parent' ? 'parents.html' : 'classes.html';
    }

    function render() {
      var up = mode === 'up';
      $('#tabIn').setAttribute('aria-selected', String(!up));
      $('#tabUp').setAttribute('aria-selected', String(up));
      $('#nameField').hidden = !up;
      if ($('#roleWrap')) $('#roleWrap').hidden = !up;
      $('#forgot').hidden = up;
      $('#authCta').textContent = up ? 'Create my account →' : 'Sign in →';
      $('#pw').setAttribute('autocomplete', up ? 'new-password' : 'current-password');
      if ($('#roleTeacherBtn')) $('#roleTeacherBtn').setAttribute('aria-pressed', String(selectedRole === 'teacher'));
      if ($('#roleParentBtn')) $('#roleParentBtn').setAttribute('aria-pressed', String(selectedRole === 'parent'));
      if ($('#em')) $('#em').placeholder = selectedRole === 'parent' ? 'parent@email.com' : 'you@school.edu';
    }

    if ($('#roleTeacherBtn')) $('#roleTeacherBtn').addEventListener('click', function () { selectedRole = 'teacher'; render(); });
    if ($('#roleParentBtn')) $('#roleParentBtn').addEventListener('click', function () { selectedRole = 'parent'; render(); });

    if (fb) {
      fb.init().then(async function (info) {
        var notice = $('#firebaseNotice');
        if (!info.enabled && notice) {
          notice.textContent = 'Firebase SDK is not configured. Check static/assets/firebase-config.js.';
          notice.hidden = false;
        } else if (info.enabled && info.user) {
          try {
            var prefs = await fb.getPreferences();
            location.replace(targetLandingForRole(prefs.role || qRole || 'teacher'));
          } catch (_) {
            location.replace(targetLandingForRole(qRole || 'teacher'));
          }
        }
      });
    }

    $('#tabIn').addEventListener('click', function () { mode = 'in'; render(); });
    $('#tabUp').addEventListener('click', function () { mode = 'up'; render(); });
    $('#authForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var em = $('#em').value.trim(), pw = $('#pw').value, nm = $('#nm').value.trim(), err = $('#formError');
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) { err.textContent = 'Please enter a valid email address.'; err.hidden = false; $('#em').focus(); return; }
      if (pw.length < 6) { err.textContent = 'Password must be at least 6 characters.'; err.hidden = false; $('#pw').focus(); return; }
      err.hidden = true;

      var btn = $('#authCta');
      btn.disabled = true;
      var op = mode === 'up'
        ? fb.signUpEmail(nm, em, pw, { role: selectedRole })
        : fb.signInEmail(em, pw);
      op.then(async function () {
        if (mode === 'up') {
          location.href = targetLandingForRole(selectedRole);
        } else {
          var prefs = await fb.getPreferences().catch(function () { return {}; });
          location.href = targetLandingForRole(prefs.role || qRole || 'teacher');
        }
      }).catch(function (authErr) {
        btn.disabled = false;
        err.style.color = '';
        err.textContent = authErr.message || 'Sign-in failed.';
        err.hidden = false;
      });
    });

    var googleBtn = $('#googleBtn');
    if (googleBtn) {
      googleBtn.addEventListener('click', function () {
        var err = $('#formError');
        err.hidden = true;
        googleBtn.disabled = true;
        fb.signInGoogle(mode === 'up' ? { role: selectedRole } : null).then(async function () {
          var prefs = await fb.getPreferences().catch(function () { return {}; });
          location.href = targetLandingForRole(prefs.role || (mode === 'up' ? selectedRole : qRole) || 'teacher');
        }).catch(function (authErr) {
          googleBtn.disabled = false;
          err.style.color = '';
          err.textContent = authErr.message || 'Google sign-in failed.';
          err.hidden = false;
        });
      });
    }

    var forgotLink = $('#forgot');
    if (forgotLink) {
      forgotLink.addEventListener('click', function (e) {
        e.preventDefault();
        var em = $('#em').value.trim(), err = $('#formError');
        if (!em) {
          err.textContent = 'Enter your email address first to receive a password reset link.';
          err.hidden = false;
          $('#em').focus();
          return;
        }
        fb.resetPassword(em).then(function () {
          err.style.color = '#1E6B43';
          err.textContent = 'Password reset email sent to ' + em + '.';
          err.hidden = false;
        }).catch(function (resetErr) {
          err.style.color = '';
          err.textContent = resetErr.message;
          err.hidden = false;
        });
      });
    }
    render();
  }

  /* ---------------- Classes (Cloud Firestore) ---------------- */
  async function initClasses() {
    var user = await requireFirebaseSession();
    if (!user) return;

    var fb = fbReady();
    function render(list, counts, testCounts) {
      $('#classGrid').innerHTML = list.length ? list.map(function (c) {
        var n = (counts && typeof counts[c.id] === 'number') ? counts[c.id] : (DEFAULT_COUNTS[c.id] || 0);
        var tCount = (testCounts && typeof testCounts[c.id] === 'number' && testCounts[c.id] > 0) ? testCounts[c.id] : (c.tests || 0);
        var badge = c.isDemo ? '<span class="pill-tag red" style="font-size:10px">Sample Demo</span>' : '';
        return '<div class="class-card" style="position:relative">' +
          '<button type="button" class="btn-del" data-del-class="' + esc(c.id) + '" title="Delete class ' + esc(c.name) + '" aria-label="Delete class ' + esc(c.name) + '" style="position:absolute;top:10px;right:10px;z-index:2">✕</button>' +
          '<a href="students.html?class=' + encodeURIComponent(c.id) + '" style="display:flex;flex:1;text-decoration:none;color:inherit">' +
          '<span class="spine" aria-hidden="true"></span><span class="body">' +
          badge +
          '<span class="label muted">' + esc(c.grade) + ' · ' + esc(c.subject) + '</span>' +
          '<span class="name" style="font-size:34px">' + esc(c.name) + '</span>' +
          '<span class="row between small" style="margin-top:auto"><span>' + n + ' students</span><span>' + tCount + ' assessments</span></span>' +
          '<span class="small red">' + esc(c.note || '') + '</span></span></a></div>';
      }).join('') : '<div class="card card-pad small muted">No classes yet. Click “＋ Create a class” to add one.</div>';
    }

    async function refreshFromFirestore() {
      var results = await Promise.all([fb.loadClasses(), fb.loadAssessments()]);
      var list = results[0] || [];
      var assessments = results[1] || [];
      mem.classes = list;
      var counts = {};
      var testCounts = {};
      assessments.forEach(function (a) {
        if (a.classId) testCounts[a.classId] = (testCounts[a.classId] || 0) + 1;
      });
      await Promise.all(mem.classes.map(async function (c) {
        var stu = await fb.loadStudents(c.id);
        mem.studentsByClass[c.id] = cleanStudentList(stu || []);
        counts[c.id] = mem.studentsByClass[c.id].length;
      }));
      render(mem.classes, counts, testCounts);
    }

    $('#classGrid').addEventListener('click', async function (e) {
      var delBtn = e.target.closest('[data-del-class]');
      if (!delBtn) return;
      e.preventDefault();
      e.stopPropagation();
      var cid = delBtn.dataset.delClass;
      var target = (mem.classes || []).filter(function (c) { return c.id === cid; })[0];
      if (!confirm('Delete class ' + (target ? target.name : cid) + ' and its student roster?')) return;
      await fb.deleteClass(cid);
      await refreshFromFirestore();
    });

    var form = $('#classForm');
    $('#openForm').addEventListener('click', function () { form.hidden = false; $('#cn').focus(); });
    $('#closeForm').addEventListener('click', function () { form.hidden = true; });
    $('#createClass').addEventListener('submit', async function (e) {
      e.preventDefault();
      var name = $('#cn').value.trim(); if (!name) { $('#cn').focus(); return; }
      var id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + Date.now().toString(36);
      var newCls = { id: id, name: name, grade: $('#cg').value, subject: $('#cs').value, tests: 0, note: 'Add students to begin →', createdAt: Date.now() };
      await fb.saveClass(newCls);
      await fb.savePreferences({ currentClassId: id });
      location.href = 'students.html?class=' + encodeURIComponent(id);
    });

    await refreshFromFirestore();
  }

  /* ---------------- Students (Cloud Firestore) ---------------- */
  async function initStudents() {
    var user = await requireFirebaseSession();
    if (!user) return;

    var fb = fbReady();
    var prefs = await fb.getPreferences();
    var allClasses = await fb.loadClasses();
    var id = getQueryParam('class') || prefs.currentClassId || (allClasses[0] && allClasses[0].id) || 'demo-7b';
    mem.currentClassId = id;
    await fb.savePreferences({ currentClassId: id });

    var cls = allClasses.filter(function (c) { return c.id === id; })[0] || allClasses[0] || DEFAULT_CLASSES[0];
    $('#className').textContent = cls.name + ' ' + cls.subject;
    var pending = [];

    var currentRoster = cleanStudentList(await fb.loadStudents(id) || []);
    mem.studentsByClass[id] = currentRoster;

    function showNotice(msg) {
      var el = $('#rosterNotice');
      if (!el) return;
      el.textContent = msg;
      el.hidden = false;
      setTimeout(function () { el.hidden = true; }, 4000);
    }

    function render() {
      $('#studentCount').textContent = currentRoster.length;
      $('#roster').innerHTML = currentRoster.length ? currentRoster.map(function (s) {
        return '<div class="roster-row"><span>' + esc(s.roll) + '</span><span style="font-weight:600">' + esc(s.name) + '</span><span class="muted" style="overflow:hidden;text-overflow:ellipsis">' + esc(s.email || '—') + '</span><span style="text-align:right"><button type="button" class="btn-del" data-del="' + esc(s.roll) + '" title="Remove ' + esc(s.name) + '" aria-label="Delete student">✕</button></span></div>';
      }).join('') : '<div class="small muted" style="padding:16px">No students yet. Add one below or import your class list.</div>';
    }

    async function persistRoster(nextList) {
      currentRoster = cleanStudentList(nextList);
      mem.studentsByClass[id] = currentRoster;
      render();
      await fb.saveStudents(id, currentRoster);
    }

    $('#roster').addEventListener('click', async function (e) {
      var b = e.target.closest('[data-del]');
      if (!b) return;
      var roll = b.dataset.del;
      var removed = currentRoster.filter(function (s) { return String(s.roll) === String(roll); })[0];
      var nextList = currentRoster.filter(function (s) { return String(s.roll) !== String(roll); });
      await persistRoster(nextList);
      showNotice('Removed ' + (removed ? removed.name : 'Roll #' + roll) + ' from Firestore roster.');
    });

    var cleanBtn = $('#cleanJunkBtn');
    if (cleanBtn) {
      cleanBtn.addEventListener('click', async function () {
        var before = currentRoster.length;
        await persistRoster(currentRoster);
        var diff = before - currentRoster.length;
        showNotice(diff > 0 ? ('✓ Purged ' + diff + ' junk/duplicate student entries.') : '✓ Roster is clean. No junk entries found.');
      });
    }

    var resetBtn = $('#resetRosterBtn');
    if (resetBtn) {
      resetBtn.hidden = !(cls.isDemo || DEFAULT_STUDENTS[id]);
      resetBtn.addEventListener('click', async function () {
        var defaultList = (DEFAULT_STUDENTS[id] || DEFAULT_STUDENTS['demo-7b']).map(function (s) { return Object.assign({}, s); });
        await persistRoster(defaultList);
        showNotice('✓ Restored ' + cls.name + ' in Firestore (' + defaultList.length + ' students).');
      });
    }

    var clearBtn = $('#clearAllBtn');
    if (clearBtn) {
      clearBtn.addEventListener('click', async function () {
        if (confirm('Clear all students from ' + cls.name + ' roster?')) {
          await persistRoster([]);
          showNotice('Roster cleared in Firestore.');
        }
      });
    }

    $('#addStudent').addEventListener('submit', async function (e) {
      e.preventDefault();
      var name = $('#nn').value.trim(); if (!name) { $('#nn').focus(); return; }
      if (isJunkStudent({ name: name })) {
        alert('Please enter a valid student name.');
        $('#nn').focus();
        return;
      }
      var roll = $('#nr').value.trim() || String(currentRoster.length + 1).padStart(2, '0');
      var next = currentRoster.concat([{ roll: roll, name: name, email: '' }]);
      $('#nr').value = ''; $('#nn').value = ''; $('#nn').focus();
      await persistRoster(next);
      showNotice('✓ Saved ' + name + ' (Roll ' + roll + ') to Firestore');
    });

    function pickCol(headers, re) { for (var i = 0; i < headers.length; i++) if (re.test(headers[i])) return i; return -1; }

    function showPreview(fileName, rows) {
      if (!rows.length) return;
      var headers = rows[0].map(function (h) { return String(h || '').trim(); });
      var iRoll = pickCol(headers, /roll|no\.?$|number|id/i), iName = pickCol(headers, /name/i), iEmail = pickCol(headers, /mail/i);
      if (iName < 0) iName = iRoll === 0 ? 1 : 0;
      var body = rows.slice(1).filter(function (r) { return r.some(function (c) { return String(c || '').trim(); }); });
      var seen = {}, issues = []; pending = [];
      body.forEach(function (r, n) {
        var roll = iRoll >= 0 ? String(r[iRoll] || '').trim() : String(n + 1).padStart(2, '0');
        var name = String(r[iName] || '').trim();
        var email = iEmail >= 0 ? String(r[iEmail] || '').trim() : '';
        if (!name) { issues.push('Row ' + (n + 2) + ': name is empty'); return; }
        if (isJunkStudent({ name: name, roll: roll })) { issues.push('Row ' + (n + 2) + ': junk / placeholder name skipped'); return; }
        if (roll && seen[roll]) { issues.push('Row ' + (n + 2) + ': roll ' + roll + ' appears twice'); return; }
        seen[roll] = true; pending.push({ roll: roll, name: name, email: email });
      });
      $('#importFile').textContent = fileName + ' · ' + body.length + ' rows';
      $('#mapping').innerHTML = headers.map(function (h, i) {
        var to = i === iRoll ? '→ Roll ✓' : i === iName ? '→ Name ✓' : i === iEmail ? '→ Email ✓' : 'ignored';
        return '<span class="row between"><span>“' + esc(h || 'Column ' + (i + 1)) + '”</span><span' + (to === 'ignored' ? ' class="muted"' : '') + '>' + to + '</span></span>';
      }).join('');
      $('#issues').innerHTML = issues.length ? issues.map(function (t) { return '<span>● ' + esc(t) + '</span>'; }).join('') : '<span style="color:#24532F">No problems found.</span>';
      $('#doImport').textContent = 'Import ' + pending.length + ' students' + (issues.length ? ' · skip ' + issues.length : '');
      $('#doImport').disabled = !pending.length;
      $('#importPreview').hidden = false; $('#importDone').hidden = true;
    }

    function parseCSV(text) {
      var rows = [], row = [], cell = '', q = false;
      for (var i = 0; i < text.length; i++) {
        var ch = text[i];
        if (q) { if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; }
        else if (ch === '"') q = true;
        else if (ch === ',' || ch === ';' || ch === '\t') { row.push(cell); cell = ''; }
        else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
        else if (ch !== '\r') cell += ch;
      }
      if (cell || row.length) { row.push(cell); rows.push(row); }
      return rows;
    }

    function loadSheetJS(cb) {
      if (window.XLSX) return cb();
      var s = document.createElement('script');
      s.src = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js';
      s.onload = cb; s.onerror = function () { alert('Could not load the Excel reader. Save the sheet as CSV and try again.'); };
      document.head.appendChild(s);
    }

    var input = $('#csv');
    wireDrop($('#csvDrop'), input);
    input.addEventListener('files', function (e) {
      var f = e.detail && e.detail[0]; if (!f) return;
      var reader = new FileReader();
      if (/\.csv$/i.test(f.name)) {
        reader.onload = function () { showPreview(f.name, parseCSV(String(reader.result))); };
        reader.readAsText(f);
      } else {
        loadSheetJS(function () {
          reader.onload = function () {
            var wb = window.XLSX.read(new Uint8Array(reader.result), { type: 'array' });
            var ws = wb.Sheets[wb.SheetNames[0]];
            showPreview(f.name, window.XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' }));
          };
          reader.readAsArrayBuffer(f);
        });
      }
    });

    $('#sampleImport').addEventListener('click', function () {
      var names = ['Naina Patel', 'Rohan Das', 'Sara Khan', 'Vivaan Joshi', 'Anaya Gupta', 'Arjun Nair', 'Myra Singh', 'Reyansh Bose'];
      var rows = [['Roll No.', 'Student Name', 'Parent Email', 'House']];
      names.forEach(function (n, i) { rows.push([String(i + 7).padStart(2, '0'), n, '', 'Blue']); });
      rows.push(['12', 'Duplicate Roll', '', 'Red']); rows.push(['15', '', '', 'Green']);
      showPreview('sample_class_list.xlsx', rows);
    });

    $('#doImport').addEventListener('click', async function () {
      var have = {};
      currentRoster.forEach(function (s) { have[s.roll] = true; });
      var added = pending.filter(function (s) { return !have[s.roll]; });
      await persistRoster(currentRoster.concat(added));
      $('#importPreview').hidden = true;
      $('#importDone').hidden = false; $('#importDone').textContent = '✓ ' + added.length + ' students saved to Firestore for ' + cls.name + '.';
    });

    $('#downloadTemplate').addEventListener('click', function (e) {
      e.preventDefault();
      download('inkgrade_class_template.csv', 'Roll No.,Student Name,Parent Email\n01,Example Student,parent@example.com\n');
    });

    render();
  }

  function download(name, text) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
  }

  /* ---------------- Assessment (Cloud Firestore) ---------------- */
  async function initAssessment() {
    var user = await requireFirebaseSession();
    if (!user) return;

    var fb = fbReady();
    var topics = [
      'Adding unlike fractions', 'Subtracting fractions', 'Multiplying fractions', 'Dividing fractions', 'Simplifying',
      'Linear equations', 'Order of operations (PEMDAS)', 'Word problems',
      'Capitalization & punctuation', 'Subject-verb agreement', 'Verb tense & irregular verbs', 'Spelling & homophones', 'Grammar & comprehension'
    ];
    var qs = [
      { marks: 1, topic: 'Adding unlike fractions' }, { marks: 1, topic: 'Multiplying fractions' }, { marks: 1, topic: 'Simplifying' },
      { marks: 1, topic: 'Subtracting fractions' }, { marks: 1, topic: 'Dividing fractions' }
    ];
    var files = [];

    function renderQs() {
      var dl = '<datalist id="topicSuggestions">' + topics.map(function (t) { return '<option value="' + esc(t) + '">'; }).join('') + '</datalist>';
      $('#questions').innerHTML = dl + qs.map(function (q, i) {
        var delBtn = qs.length > 1
          ? '<button type="button" class="btn-del" data-del-q="' + i + '" title="Remove question Q' + (i + 1) + '" aria-label="Remove Q' + (i + 1) + '">✕</button>'
          : '<span></span>';
        return '<div class="q-row"><span class="qn">Q' + (i + 1) + '</span>' +
          '<label class="sr-only" for="qm' + i + '">Marks for Q' + (i + 1) + '</label><input id="qm' + i + '" data-i="' + i + '" data-k="marks" class="input" type="number" min="0" value="' + q.marks + '" style="min-height:40px;width:70px">' +
          '<label class="sr-only" for="qt' + i + '">Topic for Q' + (i + 1) + '</label><input id="qt' + i + '" list="topicSuggestions" data-i="' + i + '" data-k="topic" class="input tag" value="' + esc(q.topic) + '" placeholder="Optional — auto-detect if blank" style="min-height:40px;width:100%">' +
          delBtn + '</div>';
      }).join('');
    }
    $('#questions').addEventListener('click', function (e) {
      var b = e.target.closest('[data-del-q]');
      if (!b || qs.length <= 1) return;
      qs.splice(+b.dataset.delQ, 1);
      renderQs();
    });
    var clearTopicsBtn = $('#clearTopicsBtn');
    if (clearTopicsBtn) {
      clearTopicsBtn.addEventListener('click', function () {
        qs = qs.map(function (q) { return { marks: q.marks, topic: '' }; });
        renderQs();
      });
    }
    function renderFiles() {
      $('#fileList').innerHTML = files.length
        ? files.map(function (f) { return '<span class="file-row"><span>' + esc(f.name) + '</span><span style="color:#C9CEE0">' + (f.pages || 1) + ((f.pages || 1) === 1 ? ' page' : ' pages') + '</span></span>'; }).join('')
        : '<span class="tiny" style="color:#C9CEE0">No sheets dropped yet — upload student worksheets or click Mark to use class roster.</span>';
      $('#markBtn').textContent = files.length ? ('Mark ' + files.length + ' uploaded sheet' + (files.length === 1 ? '' : 's') + ' →') : 'Create & mark assessment →';
    }
    $('#questions').addEventListener('input', function (e) {
      var el = e.target; if (!el.dataset.k) return;
      qs[+el.dataset.i][el.dataset.k] = el.dataset.k === 'marks' ? +el.value : el.value;
    });
    $('#addQ').addEventListener('click', function () { qs.push({ marks: 1, topic: qs[0] ? qs[0].topic : topics[0] }); renderQs(); });

    var input = $('#sheets');
    wireDrop($('#sheetDrop'), input);
    input.addEventListener('files', function (e) {
      Array.prototype.forEach.call(e.detail || [], function (f) {
        if (!/\.(pdf|jpe?g|png|webp)$/i.test(f.name)) return;
        files.push({ name: f.name, pages: 1, fileObj: f });
      });
      renderFiles();
    });
    $('#key').addEventListener('change', function () { if (this.files[0]) $('#keyName').textContent = '✓ ' + this.files[0].name + ' — replace'; });

    var classList = await fb.loadClasses() || DEFAULT_CLASSES;
    var savedList = await fb.loadAssessments() || [];

    function renderSavedAssessments() {
      var box = $('#savedAssessments');
      if (!box) return;
      if (!savedList.length) {
        box.innerHTML = '<span class="small muted">No saved assessments yet. Click “Mark” on the right to save your first assessment to Firebase.</span>';
        return;
      }
      box.innerHTML = savedList.map(function (a) {
        var cls = classList.filter(function (c) { return c.id === a.classId; })[0];
        var clsLabel = cls ? (cls.name + ' ' + cls.subject) : (a.classId || '');
        var rowCount = (a.resultsRows || []).length;
        return '<div class="row between center gap-12" style="padding:10px 12px;border:1px solid var(--rule);background:var(--paper)">' +
          '<div class="stack gap-2"><strong>' + esc(a.title || 'Assessment') + '</strong>' +
          '<span class="tiny muted">' + esc(clsLabel) + (a.date ? ' · ' + esc(a.date) : '') + ' · ' + rowCount + ' student(s)</span></div>' +
          '<div class="row gap-8 center">' +
          '<a class="btn" style="min-height:34px;padding:0 12px;font-size:12px" href="results.html?assessment=' + encodeURIComponent(a.id) + '">Open results →</a>' +
          '<button type="button" class="btn-del" data-del-asm="' + esc(a.id) + '" title="Delete assessment">✕</button>' +
          '</div></div>';
      }).join('');
    }

    var savedBox = $('#savedAssessments');
    if (savedBox) {
      savedBox.addEventListener('click', async function (e) {
        var b = e.target.closest('[data-del-asm]');
        if (!b) return;
        var aid = b.dataset.delAsm;
        await fb.deleteAssessment(aid);
        savedList = savedList.filter(function (a) { return a.id !== aid; });
        renderSavedAssessments();
      });
    }

    var isSavingAssessment = false;
    $('#markBtn').addEventListener('click', async function (e) {
      e.preventDefault();
      if (isSavingAssessment) return;
      isSavingAssessment = true;
      var markBtn = $('#markBtn');
      if (markBtn) { markBtn.disabled = true; markBtn.textContent = 'Marking sheets…'; }

      var classId = $('#ac') ? $('#ac').value : 'demo-7b';
      var stuList = cleanStudentList(await fb.loadStudents(classId) || []);
      var qLen = qs.length || 5;
      var qpInput = $('#key');
      var qpFile = (qpInput && qpInput.files && qpInput.files[0]) ? qpInput.files[0] : null;
      var uploadedFiles = files.filter(function (f) { return Boolean(f.fileObj); });

      var realRows = [];
      var submissionIdsByStudent = {};
      var unnamedList = [];

      if (uploadedFiles.length > 0) {
        var autoTopicsMode = qs.every(function (q) { return !String(q.topic || '').trim(); });
        var collected = [];
        var maxAnnsCount = 0;

        for (var fi = 0; fi < uploadedFiles.length; fi++) {
          var item = uploadedFiles[fi];
          if (markBtn) markBtn.textContent = 'Marking ' + (fi + 1) + ' / ' + uploadedFiles.length + '…';
          try {
            var formData = new FormData();
            formData.append('files', item.fileObj);
            if (qpFile) formData.append('question_paper', qpFile);
            var [gradeRes, previewUrl] = await Promise.all([
              fb.authFetch('/api/grade', { method: 'POST', body: formData }),
              fb.compressImageToDataUrl(item.fileObj, 1000, 0.72)
            ]);
            var graded = await gradeRes.json();
            var subId = 'tsub_' + Date.now().toString(36) + '_' + fi;
            var fnLower = String(item.name || '').toLowerCase();
            var fnMatch = stuList.filter(function (s) {
              var firstToken = String(s.name || '').trim().toLowerCase().split(/\s+/)[0];
              return firstToken && firstToken.length > 2 && fnLower.indexOf(firstToken) !== -1;
            })[0];
            var matchedName = graded.student_name && graded.student_name !== 'Student Exam'
              ? graded.student_name
              : ((fnMatch && fnMatch.name) || (stuList[fi] && stuList[fi].name) || item.name.replace(/\.[^.]+$/, ''));

            var subPayload = Object.assign({}, graded, {
              id: subId,
              portal: 'teacher',
              classId: classId,
              assessmentTitle: $('#at').value || 'Assessment',
              student_name: matchedName,
              subject: $('#at').value || graded.subject || 'Assessment',
              title: matchedName + ' — ' + ($('#at').value || item.name),
              preview_data_url: previewUrl || '',
              createdAt: Date.now()
            });
            if (Array.isArray(subPayload.pages) && subPayload.pages[0] && previewUrl) {
              subPayload.pages[0].preview_data_url = previewUrl;
            }
            await fb.saveSubmission(subPayload);
            submissionIdsByStudent[matchedName] = subId;
            if (!graded.api_key_needed && graded.telemetry) {
              fb.logGenerationCost({
                id: 'cost_sub_' + subId,
                submissionId: subId,
                type: 'red_pen',
                portal: 'teacher',
                modelOrVoice: graded.telemetry.model_used || 'gemini-flash-latest',
                promptTokens: graded.telemetry.prompt_tokens || 0,
                candidateTokens: graded.telemetry.candidate_tokens || 0,
                totalTokens: graded.telemetry.total_tokens || 0,
                costUsd: parseFloat(String(graded.telemetry.cost_usd || '0').replace('$', '')) || 0,
                latencySec: graded.telemetry.latency_sec || 0
              }).catch(function () {});
            }

            var anns = Array.isArray(graded.annotations) ? graded.annotations : [];
            if (anns.length > maxAnnsCount) maxAnnsCount = anns.length;
            collected.push({ matchedName: matchedName, subId: subId, graded: graded, anns: anns });
          } catch (gradeErr) {
            var fallbackName = (stuList[fi] && stuList[fi].name) || item.name;
            collected.push({ matchedName: fallbackName, subId: '', graded: { overall_score: 'Error', api_key_needed: true }, anns: [] });
          }
        }

        if (autoTopicsMode && maxAnnsCount > 0) {
          qLen = maxAnnsCount;
          qs = qs.slice(0, maxAnnsCount);
          while (qs.length < maxAnnsCount) qs.push({ marks: 1, topic: '' });
        }

        collected.forEach(function (entry) {
          var marks = [];
          for (var qi = 0; qi < qLen; qi++) {
            var ann = entry.anns[qi];
            if (ann) {
              if (qs[qi] && !String(qs[qi].topic || '').trim() && ann.topic) {
                qs[qi].topic = String(ann.topic).trim();
              }
              marks.push(ann.status === 'correct' ? 'v' : 'x');
            } else {
              marks.push(entry.graded.api_key_needed ? '?' : 'x');
            }
          }
          realRows.push({
            student: entry.matchedName,
            marks: marks,
            submissionId: entry.subId,
            status: entry.graded.overall_score || ''
          });
        });
      } else {
        realRows = (stuList.length ? stuList : DEFAULT_STUDENTS['demo-7b']).map(function (s, idx) {
          var base = DEFAULT_RESULTS_ROWS[idx] ? DEFAULT_RESULTS_ROWS[idx].slice(1) : [];
          var marks = [];
          for (var qi = 0; qi < qLen; qi++) {
            marks.push(base[qi] || (qi % 3 === 0 ? 'x' : 'v'));
          }
          return { student: s.name, marks: marks };
        });
        unnamedList = DEFAULT_UNNAMED.map(function (u) {
          var uMarks = [];
          for (var qi = 0; qi < qLen; qi++) uMarks.push((u.marks && u.marks[qi]) || 'v');
          return Object.assign({}, u, { marks: uMarks });
        });
      }

      var payload = {
        title: $('#at').value || 'Assessment',
        classId: classId,
        date: $('#ad') ? $('#ad').value : new Date().toISOString().slice(0, 10),
        questions: qs,
        files: files.map(function (f) { return { name: f.name, pages: f.pages || 1 }; }),
        resultsRows: realRows,
        submissionIdsByStudent: submissionIdsByStudent,
        unnamedSheets: unnamedList
      };
      var savedId = await fb.saveAssessment(payload);
      var targetCls = classList.filter(function (c) { return c.id === classId; })[0];
      if (targetCls) {
        targetCls.tests = (targetCls.tests || 0) + 1;
        targetCls.note = (payload.title || 'Assessment') + ' · saved';
        await fb.saveClass(targetCls);
      }
      location.href = 'results.html?assessment=' + encodeURIComponent(savedId);
    });

    var ac = $('#ac');
    if (ac) {
      var counts = {};
      await Promise.all(classList.map(async function (c) {
        var stu = await fb.loadStudents(c.id);
        counts[c.id] = stu ? stu.length : (DEFAULT_COUNTS[c.id] || 0);
      }));
      ac.innerHTML = classList.map(function (c) {
        return '<option value="' + esc(c.id) + '">' + esc(c.name) + ' ' + esc(c.subject) + ' · ' + (counts[c.id] || 0) + ' students</option>';
      }).join('');
    }
    renderQs(); renderFiles(); renderSavedAssessments();
  }

  /* ---------------- Results (Cloud Firestore) ---------------- */
  async function initResults() {
    var user = await requireFirebaseSession();
    if (!user) return;

    var fb = fbReady();
    var targetId = getQueryParam('assessment');
    var allClasses = await fb.loadClasses() || DEFAULT_CLASSES;
    var assessments = await fb.loadAssessments() || [];
    var activeAssessment = (targetId && assessments.filter(function (a) { return a.id === targetId; })[0]) || assessments[0];

    if (!activeAssessment) {
      var classId = (allClasses[0] && allClasses[0].id) || 'demo-7b';
      var stuList = cleanStudentList(await fb.loadStudents(classId) || []);
      activeAssessment = {
        id: 'asm_default_fractions',
        title: 'Fractions Quiz',
        classId: classId,
        date: '2026-11-27',
        questions: [
          { marks: 1, topic: 'Adding unlike fractions' },
          { marks: 1, topic: 'Multiplying fractions' },
          { marks: 1, topic: 'Simplifying' },
          { marks: 1, topic: 'Subtracting fractions' },
          { marks: 1, topic: 'Dividing fractions' }
        ],
        resultsRows: (stuList.length ? stuList : DEFAULT_STUDENTS['demo-7b']).map(function (s, idx) {
          var marks = DEFAULT_RESULTS_ROWS[idx] ? DEFAULT_RESULTS_ROWS[idx].slice(1) : ['v', 'v', 'v', 'v', 'v'];
          return { student: s.name, marks: marks };
        }),
        unnamedSheets: DEFAULT_UNNAMED.map(function (u) { return Object.assign({}, u); })
      };
      await fb.saveAssessment(activeAssessment);
      assessments = [activeAssessment];
    }

    var selEl = $('#assessmentSelect');
    if (selEl) {
      selEl.innerHTML = assessments.map(function (a) {
        return '<option value="' + esc(a.id) + '"' + (a.id === activeAssessment.id ? ' selected' : '') + '>' + esc(a.title || 'Assessment') + '</option>';
      }).join('');
      selEl.addEventListener('change', function () {
        location.href = 'results.html?assessment=' + encodeURIComponent(selEl.value);
      });
    }

    var activeCls = allClasses.filter(function (c) { return c.id === activeAssessment.classId; })[0];
    if ($('#resultsTitle')) $('#resultsTitle').textContent = activeAssessment.title || 'Assessment Results';
    if ($('#resultsMeta')) {
      $('#resultsMeta').textContent = (activeCls ? (activeCls.name + ' ' + activeCls.subject) : (activeAssessment.classId || 'Class')) +
        (activeAssessment.date ? (' · given ' + activeAssessment.date) : '');
    }

    // Firestore does not allow nested arrays directly; support serialized object rows cleanly
    function normalizeRows(raw) {
      return (raw || []).map(function (r) {
        if (Array.isArray(r)) return r;
        if (r && Array.isArray(r.marks)) return [r.student].concat(r.marks);
        return ['Student', 'v', 'v', 'v', 'v', 'v'];
      });
    }
    function serializeRows(arr) {
      return arr.map(function (r) { return { student: r[0], marks: r.slice(1) }; });
    }

    var rows = normalizeRows(activeAssessment.resultsRows);
    var qCount = (activeAssessment.questions && activeAssessment.questions.length) || (rows[0] ? Math.max(1, rows[0].length - 1) : 5);
    var unnamed = activeAssessment.unnamedSheets || [];
    var classRoster = await fb.loadStudents(activeAssessment.classId || 'demo-7b') || [];
    var roster = ['Naina Patel', 'Rohan Das', 'Sara Khan', 'Vivaan Joshi'];

    async function persistAssessmentState() {
      activeAssessment.resultsRows = serializeRows(rows);
      activeAssessment.unnamedSheets = unnamed;
      await fb.saveAssessment(activeAssessment);
    }

    function render() {
      var headEl = $('#registerHead');
      if (headEl) {
        var qCols = [];
        for (var qi = 0; qi < qCount; qi++) qCols.push('<th>Q' + (qi + 1) + '</th>');
        headEl.innerHTML = '<tr><th>Student</th>' + qCols.join('') + '<th class="total">/' + qCount + '</th><th><span class="sr-only">Open sheet</span></th></tr>';
      }
      if ($('#avgTotal')) $('#avgTotal').textContent = '/' + qCount;

      var subMap = activeAssessment.submissionIdsByStudent || {};
      $('#register').innerHTML = rows.map(function (r, ri) {
        var marks = r.slice(1, qCount + 1);
        while (marks.length < qCount) marks.push('v');
        var total = marks.filter(function (m) { return m === 'v'; }).length;
        var sampleKey = ri === 0 ? 'user_math_photo.jpg' : ri === 2 ? 'roll37_class9' : ri === 1 ? 'math_grade7_algebra.png' : 'english_grade5_grammar.png';
        var subId = subMap[r[0]];
        var sheetHref = subId ? ('viewer.html?submission=' + encodeURIComponent(subId) + '&single=1') : ('viewer.html?sample=' + sampleKey + '&single=1');
        return '<tr><td>' + esc(r[0]) + '</td>' + marks.map(function (m, qi) {
          var markChar = m === 'v' ? '✓' : (m === '?' ? '?' : '✗');
          return '<td class="' + (m === 'v' ? '' : 'x') + '"><button type="button" data-r="' + ri + '" data-q="' + (qi + 1) + '" aria-label="' + esc(r[0]) + ' Q' + (qi + 1) + ': ' + (m === 'v' ? 'right' : m === '?' ? 'ungraded' : 'wrong') + '. Click to change." style="border:0;background:none;font:inherit;color:inherit;cursor:pointer;min-width:36px;min-height:40px">' + markChar + '</button></td>';
        }).join('') + '<td class="total">' + total + '</td><td class="link"><a href="' + sheetHref + '" title="Open Spatial Canvas with Red Pen Annotations">sheet ✍️</a></td></tr>';
      }).join('');

      var sum = rows.reduce(function (t, r) { return t + r.slice(1, qCount + 1).filter(function (m) { return m === 'v'; }).length; }, 0);
      $('#avg').textContent = rows.length ? (sum / rows.length).toFixed(1) : '0.0';

      // Compute weakest question/topic dynamically
      if ($('#weakestTopic')) {
        if (rows.length) {
          var worstIdx = 0, worstRight = Infinity;
          for (var qi = 0; qi < qCount; qi++) {
            var right = rows.filter(function (r) { return r[qi + 1] === 'v'; }).length;
            if (right < worstRight) { worstRight = right; worstIdx = qi; }
          }
          var qMeta = activeAssessment.questions && activeAssessment.questions[worstIdx];
          $('#weakestTopic').textContent = 'Weakest: Q' + (worstIdx + 1) + (qMeta && qMeta.topic ? (' · ' + qMeta.topic) : '');
        } else {
          $('#weakestTopic').textContent = 'Weakest: —';
        }
      }

      var totalClass = classRoster.length || rows.length;
      if ($('#totalClassCount')) $('#totalClassCount').textContent = totalClass;
      $('#markedCount').textContent = Math.min(rows.length, totalClass);
      $('#missing').textContent = Math.max(0, totalClass - rows.length);
      $('#unnamedBox').hidden = !unnamed.length;
      $('#unnamedCount').textContent = unnamed.length;
      $('#unnamed').innerHTML = unnamed.map(function (u) {
        var opts = (u.guess ? [u.guess] : ['Choose student…']).concat(roster.filter(function (n) { return n !== u.guess; }));
        return '<div class="row gap-16 center">' +
          '<span class="scrawl" aria-label="Name area from the sheet">' + esc(u.scrawl) + '</span>' +
          '<span class="small muted">' + esc(u.hint) + '</span>' +
          '<label class="small" style="font-weight:600" for="' + u.id + '">Student</label>' +
          '<select id="' + u.id + '" class="input" style="width:auto;min-height:44px;font-size:14px">' + opts.map(function (o) { return '<option>' + esc(o) + '</option>'; }).join('') + '<option value="__new">Type a new name…</option></select>' +
          '<button type="button" class="btn btn-red" data-confirm="' + u.id + '">Confirm</button></div>';
      }).join('');
    }

    $('#register').addEventListener('click', async function (e) {
      var b = e.target.closest('button[data-r]'); if (!b) return;
      var r = rows[+b.dataset.r], q = +b.dataset.q;
      r[q] = r[q] === 'v' ? 'x' : 'v';
      render();
      await persistAssessmentState();
    });
    $('#unnamed').addEventListener('click', async function (e) {
      var b = e.target.closest('[data-confirm]'); if (!b) return;
      var u = unnamed.filter(function (x) { return x.id === b.dataset.confirm; })[0];
      var name = $('#' + u.id).value;
      if (name === '__new') { name = (prompt('Student name') || '').trim(); }
      if (!name || name === 'Choose student…') { $('#' + u.id).focus(); return; }
      unnamed = unnamed.filter(function (x) { return x !== u; });
      var newMarks = (u.marks || []).slice(0, qCount);
      while (newMarks.length < qCount) newMarks.push('v');
      rows.push([name].concat(newMarks));
      render();
      await persistAssessmentState();
    });
    $('#exportCsv').addEventListener('click', function () {
      var headers = ['Student'];
      for (var qi = 0; qi < qCount; qi++) headers.push('Q' + (qi + 1));
      headers.push('Total');
      var csv = headers.join(',') + '\n' + rows.map(function (r) {
        var m = r.slice(1, qCount + 1);
        return '"' + r[0].replace(/"/g, '""') + '",' + m.map(function (x) { return x === 'v' ? 1 : 0; }).join(',') + ',' + m.filter(function (x) { return x === 'v'; }).length;
      }).join('\n');
      var slug = (activeAssessment.title || 'results').toLowerCase().replace(/[^a-z0-9]+/g, '_');
      download(slug + '_results.csv', csv);
    });
    render();
  }

  /* ---------------- Reports (Cloud Firestore) ---------------- */
  async function initReports() {
    var user = await requireFirebaseSession();
    if (!user) return;

    var fb = fbReady();
    var results = await Promise.all([fb.loadClasses(), fb.loadAssessments(), fb.loadSubmissions()]);
    var classList = results[0] || DEFAULT_CLASSES;
    var allAssessments = results[1] || [];
    var fc = $('#fc');
    var fr = $('#fr');

    if (fc && classList.length) {
      fc.innerHTML = classList.map(function (c) {
        return '<option value="' + esc(c.id) + '">' + esc(c.name + ' ' + c.subject) + '</option>';
      }).join('');
    }

    function normalizeRows(raw) {
      return (raw || []).map(function (r) {
        if (Array.isArray(r)) return r;
        if (r && Array.isArray(r.marks)) return [r.student].concat(r.marks);
        return null;
      }).filter(Boolean);
    }

    function populateAssessmentFilter(classId) {
      if (!fr) return;
      var clsAssessments = allAssessments.filter(function (a) { return a.classId === classId; });
      fr.innerHTML = '<option value="all">All saved assessments (' + clsAssessments.length + ')</option>' +
        clsAssessments.map(function (a) {
          return '<option value="' + esc(a.id) + '">' + esc(a.title || 'Assessment') + '</option>';
        }).join('');
    }

    var band = function (v) { return v < 40 ? 'hm0' : v < 70 ? 'hm1' : v < 90 ? 'hm2' : 'hm3'; };

    function renderReport() {
      var classId = fc ? fc.value : (classList[0] && classList[0].id) || 'demo-7b';
      var cls = classList.filter(function (c) { return c.id === classId; })[0] || classList[0] || DEFAULT_CLASSES[0];
      if ($('#reportHeading')) $('#reportHeading').textContent = 'Where ' + cls.name + ' is stuck.';

      var filterId = fr ? fr.value : 'all';
      var matching = allAssessments.filter(function (a) {
        return a.classId === classId && (filterId === 'all' || a.id === filterId);
      });

      if (!matching.length) {
        var fallbackTopics = [['Multiplying fractions', 91], ['Simplifying', 86], ['Subtracting fractions', 58], ['Word problems', 49], ['Dividing fractions', 44], ['Adding unlike fractions', 36]];
        var fallbackCols = ['Add', 'Subtract', 'Multiply', 'Divide', 'Simplify', 'Word probs'];
        var fallbackRows = [['Diya Kulkarni', [95, 90, 100, 92, 100, 80]], ['Kabir Shah', [80, 75, 95, 70, 90, 72]], ['Alex Miller', [20, 30, 82, 25, 78, 30]]];
        if ($('#kpiMarked')) $('#kpiMarked').textContent = '0';
        if ($('#kpiMastery')) $('#kpiMastery').textContent = '—';
        if ($('#kpiWeakest')) $('#kpiWeakest').textContent = 'No assessments yet';
        if ($('#kpiSupport')) $('#kpiSupport').innerHTML = '0 <span style="font-size:18px">students</span>';
        $('#topics').innerHTML = fallbackTopics.map(function (t) {
          return '<div class="stack gap-6"><div class="row between small"><span>' + esc(t[0]) + '</span><span style="font-weight:600">' + t[1] + '%</span></div>' +
            '<div class="bar"><span class="' + (t[1] < 50 ? 'low' : '') + '" style="width:' + t[1] + '%"></span></div></div>';
        }).join('');
        $('#heat').innerHTML = '<div class="heat-row head"><span></span>' + fallbackCols.map(function (c) { return '<span>' + c + '</span>'; }).join('') + '</div>' +
          fallbackRows.map(function (r) {
            return '<div class="heat-row"><span class="small">' + esc(r[0]) + '</span>' + r[1].map(function (v) { return '<span class="heat-cell ' + band(v) + '">' + v + '</span>'; }).join('') + '</div>';
          }).join('');
        return;
      }

      var topicStats = {};
      var studentStats = {};
      var totalSheets = 0, totalCorrect = 0, totalAnswers = 0;

      matching.forEach(function (asm) {
        var qs = asm.questions || [];
        var rows = normalizeRows(asm.resultsRows);
        rows.forEach(function (r) {
          totalSheets++;
          var sName = r[0];
          if (!studentStats[sName]) studentStats[sName] = {};
          var marks = r.slice(1);
          marks.forEach(function (m, qi) {
            var topic = (qs[qi] && qs[qi].topic) || ('Question ' + (qi + 1));
            if (!topicStats[topic]) topicStats[topic] = { ok: 0, total: 0 };
            if (!studentStats[sName][topic]) studentStats[sName][topic] = { ok: 0, total: 0 };
            topicStats[topic].total++;
            studentStats[sName][topic].total++;
            totalAnswers++;
            if (m === 'v') {
              topicStats[topic].ok++;
              studentStats[sName][topic].ok++;
              totalCorrect++;
            }
          });
        });
      });

      var topicList = Object.keys(topicStats).map(function (name) {
        var st = topicStats[name];
        return [name, st.total ? Math.round((st.ok / st.total) * 100) : 0];
      }).sort(function (a, b) { return b[1] - a[1]; });

      var masteryPct = totalAnswers ? Math.round((totalCorrect / totalAnswers) * 100) : 0;
      var weakest = topicList.length ? topicList[topicList.length - 1][0] : '—';
      var stuNames = Object.keys(studentStats);
      var needSupport = stuNames.filter(function (sName) {
        var ok = 0, tot = 0;
        Object.keys(studentStats[sName]).forEach(function (t) {
          ok += studentStats[sName][t].ok;
          tot += studentStats[sName][t].total;
        });
        return tot > 0 && (ok / tot) < 0.6;
      });

      if ($('#kpiMarked')) $('#kpiMarked').textContent = String(totalSheets);
      if ($('#kpiMastery')) $('#kpiMastery').textContent = masteryPct + '%';
      if ($('#kpiWeakest')) $('#kpiWeakest').textContent = weakest;
      if ($('#kpiSupport')) $('#kpiSupport').innerHTML = needSupport.length + ' <span style="font-size:18px">student' + (needSupport.length === 1 ? '' : 's') + '</span>';

      $('#topics').innerHTML = topicList.map(function (t) {
        return '<div class="stack gap-6"><div class="row between small"><span>' + esc(t[0]) + '</span><span style="font-weight:600">' + t[1] + '%</span></div>' +
          '<div class="bar" role="img" aria-label="' + esc(t[0]) + ': ' + t[1] + ' percent mastered"><span class="' + (t[1] < 50 ? 'low' : '') + '" style="width:' + t[1] + '%"></span></div></div>';
      }).join('');

      var cols = topicList.map(function (t) { return t[0]; });
      $('#heat').style.setProperty('--cols', String(cols.length || 1));
      $('#heat').innerHTML = '<div class="heat-row head"><span></span>' + cols.map(function (c) { return '<span>' + esc(c.split(' ').slice(0, 2).join(' ')) + '</span>'; }).join('') + '</div>' +
        stuNames.map(function (sName) {
          return '<div class="heat-row"><span class="small">' + esc(sName) + '</span>' + cols.map(function (t) {
            var st = studentStats[sName][t];
            var pct = st && st.total ? Math.round((st.ok / st.total) * 100) : 0;
            return '<span class="heat-cell ' + band(pct) + '" title="' + esc(sName) + ' · ' + esc(t) + ': ' + pct + '%">' + pct + '</span>';
          }).join('') + '</div>';
        }).join('');

      if ($('#aiLead')) {
        $('#aiLead').textContent = cls.name + ' averages ' + masteryPct + '% across ' + totalSheets + ' marked sheet(s), with the biggest gap in ' + weakest + '.';
      }
      if ($('#aiDetail')) {
        $('#aiDetail').textContent = needSupport.length
          ? ('Students needing targeted reteach (<60%): ' + needSupport.join(', ') + '.')
          : 'All tracked students are at or above 60% mastery across saved assessments.';
      }
      var weakTopics = topicList.slice(-3).reverse();
      if ($('#aiReteachList')) {
        $('#aiReteachList').innerHTML = weakTopics.length
          ? weakTopics.map(function (t) { return '<li>' + esc(t[0]) + ' (' + t[1] + '%)</li>'; }).join('')
          : '<li>No weak topics flagged yet</li>';
      }
      if ($('#aiSmallGroup')) {
        $('#aiSmallGroup').textContent = needSupport.length
          ? (needSupport.join(', ') + ' — below 60% overall')
          : 'None — all tracked students at or above 60%';
      }
      var stretchGroup = stuNames.filter(function (sName) {
        var ok = 0, tot = 0;
        Object.keys(studentStats[sName]).forEach(function (t) { ok += studentStats[sName][t].ok; tot += studentStats[sName][t].total; });
        return tot > 0 && (ok / tot) >= 0.8;
      });
      if ($('#aiStretchGroup')) {
        $('#aiStretchGroup').textContent = stretchGroup.length
          ? (stretchGroup.join(', ') + ' — 80%+ mastery')
          : 'No students at 80%+ yet';
      }
    }

    if (fc) {
      populateAssessmentFilter(fc.value);
      fc.addEventListener('change', function () {
        populateAssessmentFilter(fc.value);
        renderReport();
      });
    }
    if (fr) fr.addEventListener('change', renderReport);
    renderReport();

    $('#regen').addEventListener('click', async function () {
      var btn = this; btn.disabled = true; btn.textContent = 'Saving…';
      $('#aiLoading').hidden = false; $('#aiBody').style.opacity = '.35';
      renderReport();
      await fb.savePreferences({ lastReportSummary: $('#aiLead') ? $('#aiLead').textContent : '', lastReportAt: Date.now() });
      btn.disabled = false; btn.textContent = 'Regenerate'; $('#aiLoading').hidden = true; $('#aiBody').style.opacity = '1';
    });
    $('#copySummary').addEventListener('click', function () {
      var text = $('#aiBody').innerText; var btn = this;
      (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(function () { btn.textContent = 'Copied ✓'; setTimeout(function () { btn.textContent = 'Copy to lesson plan'; }, 1500); }, function () { prompt('Copy the summary:', text); });
    });
  }

  /* ---------------- Home (School Rollout Inquiry Modal) ---------------- */
  var _homeDone = false;
  function initHome() {
    if (_homeDone) return;
    _homeDone = true;
    var modal = $('#schoolInquiryModal');
    var openBtn = $('#openSchoolModalBtn');
    var closeBtn = $('#closeSchoolModalBtn');
    var cancelBtn = $('#cancelSchoolModalBtn');
    var form = $('#schoolInquiryForm');
    if (!modal || !openBtn || !form) return;

    var fb = fbReady();
    if (fb) fb.init();

    function openModal() {
      modal.hidden = false;
      var first = $('#inqSchool');
      if (first) first.focus();
    }
    function closeModal() {
      modal.hidden = true;
    }

    openBtn.addEventListener('click', openModal);
    if (closeBtn) closeBtn.addEventListener('click', closeModal);
    if (cancelBtn) cancelBtn.addEventListener('click', closeModal);
    modal.addEventListener('click', function (e) {
      if (e.target === modal) closeModal();
    });

    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      var submitBtn = $('#submitSchoolBtn');
      var statusEl = $('#inqStatus');
      var mailtoEl = $('#inqMailtoFallback');
      var payload = {
        school_name: ($('#inqSchool') && $('#inqSchool').value || '').trim(),
        city: ($('#inqCity') && $('#inqCity').value || '').trim(),
        contact_name: ($('#inqName') && $('#inqName').value || '').trim(),
        contact_email: ($('#inqEmail') && $('#inqEmail').value || '').trim(),
        phone: ($('#inqPhone') && $('#inqPhone').value || '').trim(),
        teacher_count: ($('#inqTeachers') && $('#inqTeachers').value || '').trim(),
        message: ($('#inqMessage') && $('#inqMessage').value || '').trim()
      };
      if (!payload.school_name || !payload.contact_name || !payload.contact_email) {
        if (statusEl) { statusEl.className = 'small issue'; statusEl.textContent = 'Please fill school name, contact name, and email.'; statusEl.hidden = false; }
        return;
      }

      if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Sending…'; }
      try {
        var res = await fetch('/api/school-inquiry', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        var data = await res.json();
        if (!res.ok) throw new Error((data && data.detail) || 'Failed to save inquiry.');

        if (fb && fb.isEnabled()) {
          try {
            await fb.saveSchoolInquiry({
              id: data.id,
              schoolName: payload.school_name,
              city: payload.city,
              contactName: payload.contact_name,
              contactEmail: payload.contact_email,
              phone: payload.phone,
              teacherCount: payload.teacher_count,
              message: payload.message,
              emailSent: Boolean(data.email_sent),
              recipients: ['info@arcsolution.com', 'anandchawla16@gmail.com'],
              createdAt: new Date().toISOString(),
              status: 'new'
            });
          } catch (_) {}
        }

        if (statusEl) {
          statusEl.className = 'ok-note small';
          statusEl.innerHTML = '<strong>Inquiry saved!</strong> Details recorded for <b>info@arcsolution.com</b> and <b>anandchawla16@gmail.com</b>' +
            (data.email_sent ? ' and email notification dispatched.' : '.');
          statusEl.hidden = false;
        }
        if (mailtoEl && data.mailto_url) {
          mailtoEl.href = data.mailto_url;
          mailtoEl.hidden = false;
        }
        form.reset();
      } catch (err) {
        if (statusEl) {
          statusEl.className = 'small issue';
          statusEl.textContent = err.message || 'Could not submit inquiry.';
          statusEl.hidden = false;
        }
      } finally {
        if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = 'Send Rollout Inquiry'; }
      }
    });
  }

  /* ---------------- Parent Portal (Children + 50/Month Limit) ---------------- */
  var _parentsDone = false;
  async function initParents() {
    if (_parentsDone) return;
    _parentsDone = true;
    var fb = fbReady();
    if (!fb) return;
    var user = await fb.requireAuth('login.html?role=parent');
    if (!user) return;

    var children = [];
    var submissions = [];
    var usage = { month: '', sheetsCount: 0, limit: 50, remaining: 50 };
    var activeResult = null;
    var currentAudio = null;

    function updateQuotaUi() {
      var used = Number(usage.sheetsCount || 0);
      var lim = Number(usage.limit || 50);
      var rem = Math.max(0, lim - used);
      var pct = Math.min(100, Math.round((used / lim) * 100));
      if ($('#parentQuotaText')) $('#parentQuotaText').textContent = used + ' / ' + lim + ' sheets';
      if ($('#parentQuotaSub')) $('#parentQuotaSub').textContent = rem + ' worksheet' + (rem === 1 ? '' : 's') + ' remaining this month';
      if ($('#parentQuotaBar')) {
        $('#parentQuotaBar').style.width = pct + '%';
        $('#parentQuotaBar').className = used >= 45 ? 'warn' : '';
      }
      var atLimit = used >= lim;
      if ($('#parentLimitBanner')) $('#parentLimitBanner').hidden = !atLimit;
      if ($('#parentGradeBtn')) $('#parentGradeBtn').disabled = atLimit;
    }

    function renderChildrenUi() {
      if ($('#childrenCountBadge')) $('#childrenCountBadge').textContent = children.length + ' added';
      if ($('#childrenList')) {
        $('#childrenList').innerHTML = children.length ? children.map(function (c) {
          return '<div class="row between center gap-8" style="padding:8px 10px;border:1px solid var(--rule);background:var(--paper)">' +
            '<div><strong>' + esc(c.name) + '</strong>' + (c.grade ? ' <span class="tiny muted">(' + esc(c.grade) + ')</span>' : '') + '</div>' +
            '<button type="button" class="btn-del" data-del-child="' + esc(c.id) + '" title="Remove child">✕</button>' +
            '</div>';
        }).join('') : '<span class="small muted">No children added yet. Add a child below to get started.</span>';
      }
      if ($('#parentChildSelect')) {
        var prev = $('#parentChildSelect').value;
        $('#parentChildSelect').innerHTML = children.length
          ? children.map(function (c) {
            return '<option value="' + esc(c.id) + '">' + esc(c.name) + (c.grade ? ' (' + esc(c.grade) + ')' : '') + '</option>';
          }).join('')
          : '<option value="">Add a child above first…</option>';
        if (prev && children.some(function (c) { return c.id === prev; })) $('#parentChildSelect').value = prev;
      }
      if ($('#historyChildFilter')) {
        var prevF = $('#historyChildFilter').value || 'all';
        $('#historyChildFilter').innerHTML = '<option value="all">All children</option>' + children.map(function (c) {
          return '<option value="' + esc(c.id) + '">' + esc(c.name) + '</option>';
        }).join('');
        $('#historyChildFilter').value = prevF;
      }
    }

    function normalizeSubjectLabel(rawSubj) {
      var s = String(rawSubj || '').trim();
      if (!s) return 'General';
      var low = s.toLowerCase();
      if (low.indexOf('math') !== -1 || low.indexOf('algebra') !== -1 || low.indexOf('fraction') !== -1 || low.indexOf('geometry') !== -1) return 'Mathematics';
      if (low.indexOf('english') !== -1 || low.indexOf('grammar') !== -1 || low.indexOf('verb') !== -1 || low.indexOf('reading') !== -1) return 'English';
      if (low.indexOf('science') !== -1 || low.indexOf('physics') !== -1 || low.indexOf('chem') !== -1 || low.indexOf('bio') !== -1) return 'Science';
      if (low.indexOf('hindi') !== -1) return 'Hindi';
      if (low.indexOf('marathi') !== -1) return 'Marathi';
      return s.split(/[-–:·]/)[0].trim() || s;
    }

    function renderTopicTrends() {
      var box = $('#parentTopicTrendsList');
      var kpiBox = $('#parentTopicKpis');
      if (!box) return;
      var filterId = ($('#historyChildFilter') && $('#historyChildFilter').value) || 'all';
      var parentSubs = (submissions || []).filter(function (s) {
        if (s.portal !== 'parent' && !s.childId) return false;
        if (filterId !== 'all' && s.childId !== filterId) return false;
        return true;
      });

      var subjectSet = {};
      var stats = {};
      parentSubs.forEach(function (s) {
        var subj = normalizeSubjectLabel(s.subject);
        var anns = Array.isArray(s.annotations) ? s.annotations : [];
        if (anns.length) {
          subjectSet[subj] = true;
        }
        anns.forEach(function (a) {
          var topic = String(a.topic || '').trim() || String(s.subject || '').trim() || 'General';
          var key = subj + '::' + topic;
          if (!stats[key]) stats[key] = { subject: subj, topic: topic, ok: 0, total: 0 };
          stats[key].total++;
          if (a.status === 'correct') stats[key].ok++;
        });
      });

      var subjSel = $('#trendSubjectFilter');
      if (subjSel) {
        var prevSubj = subjSel.value || 'all';
        var subjects = Object.keys(subjectSet).sort();
        subjSel.innerHTML = '<option value="all">All subjects</option>' + subjects.map(function (sj) {
          return '<option value="' + esc(sj) + '">' + esc(sj) + '</option>';
        }).join('');
        if (prevSubj !== 'all' && subjects.indexOf(prevSubj) !== -1) subjSel.value = prevSubj;
      }

      var selectedSubj = (subjSel && subjSel.value) || 'all';
      var focusMode = ($('#trendFocusFilter') && $('#trendFocusFilter').value) || 'all';

      var allEntries = Object.keys(stats).map(function (k) {
        var st = stats[k];
        var pct = st.total ? Math.round((st.ok / st.total) * 100) : 0;
        return { subject: st.subject, topic: st.topic, pct: pct, ok: st.ok, total: st.total };
      }).filter(function (e) {
        return selectedSubj === 'all' || e.subject === selectedSubj;
      }).sort(function (a, b) { return a.pct - b.pct; });

      var filtered = allEntries.filter(function (e) {
        if (focusMode === 'weak') return e.pct < 60;
        if (focusMode === 'strong') return e.pct >= 80;
        return true;
      });

      if (!allEntries.length) {
        if (kpiBox) kpiBox.hidden = true;
        box.innerHTML = '<span class="small muted">Upload worksheets (even without entering a topic) to build your child\'s weak-topic trend.</span>';
        if ($('#parentTopicTrendsSub')) $('#parentTopicTrendsSub').textContent = 'Auto-tracked across graded sheets';
        return;
      }

      var totOk = allEntries.reduce(function (acc, e) { return acc + e.ok; }, 0);
      var totQ = allEntries.reduce(function (acc, e) { return acc + e.total; }, 0);
      var overallPct = totQ ? Math.round((totOk / totQ) * 100) : 0;
      var weakCount = allEntries.filter(function (e) { return e.pct < 60; }).length;
      if (kpiBox) {
        kpiBox.hidden = false;
        kpiBox.innerHTML =
          '<div><div class="kpi-n" style="font-size:32px">' + overallPct + '%</div><div class="tiny label muted">Overall Mastery</div></div>' +
          '<div><div class="kpi-n" style="font-size:32px">' + allEntries.length + '</div><div class="tiny label muted">Topics Tracked</div></div>' +
          '<div><div class="kpi-n red" style="font-size:32px">' + weakCount + '</div><div class="tiny label muted">Need Practice (&lt;60%)</div></div>' +
          '<div><div class="serif" style="font-size:20px;line-height:1.2;margin-top:6px">' + esc(allEntries[0].topic) + '</div><div class="tiny label muted">Weakest (' + allEntries[0].pct + '%)</div></div>';
      }
      if ($('#parentTopicTrendsSub')) {
        $('#parentTopicTrendsSub').textContent = (selectedSubj === 'all' ? 'All subjects' : selectedSubj) + ' · Weakest: ' + allEntries[0].topic + ' (' + allEntries[0].pct + '%)';
      }

      if (!filtered.length) {
        box.innerHTML = '<span class="small muted">No topics match this mastery filter.</span>';
        return;
      }

      var grouped = {};
      filtered.forEach(function (item) {
        if (!grouped[item.subject]) grouped[item.subject] = [];
        grouped[item.subject].push(item);
      });
      box.innerHTML = Object.keys(grouped).sort().map(function (subjName) {
        var rowsHtml = grouped[subjName].map(function (item) {
          var tag = item.pct < 60
            ? '<span class="pill-tag red" style="font-size:10px">Practice</span>'
            : (item.pct >= 80 ? '<span class="pill-tag ok" style="font-size:10px">Mastered</span>' : '');
          return '<div class="stack gap-6"><div class="row between center small gap-8"><span>' + esc(item.topic) + ' <span class="tiny muted">(' + item.ok + '/' + item.total + ' Qs)</span></span>' +
            '<span class="row gap-8 center">' + tag + '<strong style="font-weight:600">' + item.pct + '%</strong></span></div>' +
            '<div class="bar"><span class="' + (item.pct < 60 ? 'low' : '') + '" style="width:' + item.pct + '%"></span></div></div>';
        }).join('');
        return '<div class="stack gap-10" style="padding-bottom:10px;border-bottom:1px dashed var(--rule)">' +
          '<div class="row between center"><span class="label" style="font-weight:600">' + esc(subjName) + '</span><span class="tiny muted">' + grouped[subjName].length + ' topic' + (grouped[subjName].length === 1 ? '' : 's') + '</span></div>' +
          rowsHtml + '</div>';
      }).join('');
    }

    function renderHistory() {
      var filterId = ($('#historyChildFilter') && $('#historyChildFilter').value) || 'all';
      var parentSubs = (submissions || []).filter(function (s) {
        if (s.portal !== 'parent' && !s.childId) return false;
        if (filterId !== 'all' && s.childId !== filterId) return false;
        return true;
      });
      renderTopicTrends();
      if (!$('#parentHistoryList')) return;
      $('#parentHistoryList').innerHTML = parentSubs.length ? parentSubs.map(function (s) {
        var topicsHtml = (Array.isArray(s.detected_topics) && s.detected_topics.length)
          ? ('<span class="tiny muted">· ' + esc(s.detected_topics.slice(0, 3).join(', ')) + '</span>') : '';
        return '<div class="card-pad row between center gap-12" style="border-bottom:1px solid var(--rule)">' +
          '<div class="stack gap-4">' +
          '<div class="row gap-8 center"><strong>' + esc(s.childName || s.student_name || 'Child') + '</strong>' +
          (s.subject ? '<span class="tiny muted">· ' + esc(s.subject) + '</span>' : '') +
          topicsHtml +
          '<span class="pill-tag red" style="font-size:10px">' + esc(s.overall_score || 'Marked') + '</span></div>' +
          '<span class="tiny muted">' + esc((s.summary || '').slice(0, 120)) + '</span>' +
          '</div>' +
          '<div class="row gap-8 center">' +
          '<a class="btn btn-navy" style="min-height:36px;padding:0 12px;font-size:12px" href="viewer.html?submission=' + encodeURIComponent(s.id) + '&single=1&role=parent">Red-Pen &amp; Voice →</a>' +
          '<button type="button" class="btn-del" data-del-psub="' + esc(s.id) + '" title="Delete worksheet">✕</button>' +
          '</div></div>';
      }).join('') : '<div class="card-pad small muted">No graded child worksheets yet. Upload one on the left to start!</div>';
    }

    function showActiveResult(sub) {
      activeResult = sub;
      if ($('#parentResultEmpty')) $('#parentResultEmpty').hidden = true;
      if ($('#parentResultCard')) $('#parentResultCard').hidden = false;
      if ($('#pResChildLabel')) $('#pResChildLabel').textContent = (sub.childName || sub.student_name || 'Child') + (sub.childGrade ? ' · ' + sub.childGrade : '');
      if ($('#pResTitle')) $('#pResTitle').textContent = sub.subject || 'Graded Worksheet';
      if ($('#pResScore')) $('#pResScore').textContent = sub.overall_score || '';
      if ($('#pResSummary')) $('#pResSummary').textContent = sub.summary || '';
      var hdrNote = $('#pResHeaderNote');
      if (hdrNote) {
        var hdrName = String(sub.header_student_name || '').trim();
        var selChild = String(sub.childName || '').trim();
        if (hdrName && selChild && hdrName.toLowerCase() !== selChild.toLowerCase() && hdrName.toLowerCase() !== 'student exam') {
          hdrNote.textContent = 'Sheet header written as "' + hdrName + '" · Saved under ' + selChild;
          hdrNote.hidden = false;
        } else {
          hdrNote.hidden = true;
        }
      }
      var topicsEl = $('#pResTopics');
      if (topicsEl) {
        var topicsList = Array.isArray(sub.detected_topics) && sub.detected_topics.length ? sub.detected_topics
          : Array.from(new Set((sub.annotations || []).map(function (a) { return a.topic; }).filter(Boolean)));
        if (topicsList.length) {
          topicsEl.innerHTML = topicsList.map(function (t) {
            return '<span class="pill-tag" style="font-size:10px;padding:2px 8px">' + esc(t) + '</span>';
          }).join('');
          topicsEl.hidden = false;
        } else {
          topicsEl.hidden = true;
        }
      }
      var imgEl = $('#pResImg');
      if (imgEl) {
        imgEl.onerror = function () {
          imgEl.onerror = null;
          if (sub.preview_data_url) imgEl.src = sub.preview_data_url;
        };
        imgEl.src = sub.preview_data_url || sub.image_url || '';
      }
      var langSel = $('#parentVoiceSelect') ? $('#parentVoiceSelect').value : 'en-male';
      var scriptText = langSel.indexOf('hi') === 0 ? (sub.voice_script_hi || sub.voice_script || sub.summary)
        : langSel.indexOf('mr') === 0 ? (sub.voice_script_mr || sub.voice_script || sub.summary)
        : (sub.voice_script || sub.summary);
      if ($('#parentVoiceScript')) $('#parentVoiceScript').textContent = scriptText || '';
      if ($('#parentSpatialBtn')) {
        $('#parentSpatialBtn').href = 'viewer.html?submission=' + encodeURIComponent(sub.id) + '&single=1&role=parent';
      }
      if ($('#parentAskReply')) { $('#parentAskReply').hidden = true; $('#parentAskReply').textContent = ''; }
    }

    async function refreshAll() {
      var res = await Promise.all([fb.loadChildren(), fb.loadSubmissions(), fb.getMonthlyUsage()]);
      children = res[0] || [];
      submissions = res[1] || [];
      usage = res[2] || usage;
      renderChildrenUi();
      updateQuotaUi();
      renderHistory();
      if (!activeResult) {
        var firstParent = submissions.filter(function (s) { return s.portal === 'parent' || s.childId; })[0];
        if (firstParent) showActiveResult(firstParent);
      }
    }

    wireDrop($('#parentAnsLabel'), $('#parentAnsFile'));
    wireDrop($('#parentQpLabel'), $('#parentQpFile'));

    if ($('#parentAnsFile')) {
      $('#parentAnsFile').addEventListener('files', function (e) {
        var f = (e.detail && e.detail[0]) || (this.files && this.files[0]);
        if ($('#parentAnsName')) $('#parentAnsName').textContent = f ? ('Selected: ' + f.name) : 'Drop or choose answer sheet';
      });
    }
    if ($('#parentQpFile')) {
      $('#parentQpFile').addEventListener('files', function (e) {
        var f = (e.detail && e.detail[0]) || (this.files && this.files[0]);
        if ($('#parentQpName')) $('#parentQpName').textContent = f ? ('QP attached: ' + f.name) : '+ Attach question paper (PDF or Image)';
      });
    }

    if ($('#addChildForm')) {
      $('#addChildForm').addEventListener('submit', async function (e) {
        e.preventDefault();
        var name = ($('#childNameInput') && $('#childNameInput').value || '').trim();
        var grade = ($('#childGradeInput') && $('#childGradeInput').value || '').trim();
        if (!name) return;
        await fb.saveChild({ name: name, grade: grade, createdAt: Date.now() });
        $('#childNameInput').value = '';
        if ($('#childGradeInput')) $('#childGradeInput').value = '';
        children = await fb.loadChildren() || [];
        renderChildrenUi();
      });
    }

    if ($('#childrenList')) {
      $('#childrenList').addEventListener('click', async function (e) {
        var btn = e.target.closest('[data-del-child]');
        if (!btn) return;
        await fb.deleteChild(btn.dataset.delChild);
        children = await fb.loadChildren() || [];
        renderChildrenUi();
      });
    }

    if ($('#historyChildFilter')) $('#historyChildFilter').addEventListener('change', renderHistory);
    if ($('#trendSubjectFilter')) $('#trendSubjectFilter').addEventListener('change', renderTopicTrends);
    if ($('#trendFocusFilter')) $('#trendFocusFilter').addEventListener('change', renderTopicTrends);

    if ($('#parentHistoryList')) {
      $('#parentHistoryList').addEventListener('click', async function (e) {
        var btn = e.target.closest('[data-del-psub]');
        if (!btn) return;
        await fb.deleteSubmission(btn.dataset.delPsub);
        submissions = await fb.loadSubmissions() || [];
        renderHistory();
      });
    }

    if ($('#parentGradeForm')) {
      $('#parentGradeForm').addEventListener('submit', async function (e) {
        e.preventDefault();
        var errEl = $('#parentError');
        errEl.hidden = true;

        var childId = $('#parentChildSelect') ? $('#parentChildSelect').value : '';
        var childObj = children.filter(function (c) { return c.id === childId; })[0];
        if (!childObj) {
          errEl.textContent = 'Please add and select a child first.';
          errEl.hidden = false;
          return;
        }
        var ansFile = $('#parentAnsFile') && $('#parentAnsFile').files && $('#parentAnsFile').files[0];
        if (!ansFile) {
          errEl.textContent = 'Please choose an answer sheet photo or PDF to mark.';
          errEl.hidden = false;
          return;
        }
        var freshUsage = await fb.getMonthlyUsage();
        if (freshUsage.sheetsCount >= freshUsage.limit) {
          usage = freshUsage;
          updateQuotaUi();
          errEl.textContent = 'Monthly limit of 50 sheets reached for this month.';
          errEl.hidden = false;
          return;
        }

        var btn = $('#parentGradeBtn');
        btn.disabled = true;
        btn.textContent = 'Grading worksheet…';
        try {
          var formData = new FormData();
          formData.append('files', ansFile);
          formData.append('portal', 'parent');
          formData.append('student_name_hint', childObj.name);
          var qpFile = $('#parentQpFile') && $('#parentQpFile').files && $('#parentQpFile').files[0];
          if (qpFile) formData.append('question_paper', qpFile);

          var [gradeRes, previewUrl] = await Promise.all([
            fb.authFetch('/api/grade', { method: 'POST', body: formData }),
            fb.compressImageToDataUrl(ansFile, 1000, 0.72)
          ]);
          var graded = await gradeRes.json();
          if (!gradeRes.ok) throw new Error((graded && graded.detail) || 'Failed to grade worksheet.');

          var subjectInput = ($('#parentSubjectInput') && $('#parentSubjectInput').value || '').trim();
          var autoSubject = subjectInput || graded.subject || (Array.isArray(graded.detected_topics) && graded.detected_topics[0]) || 'Worksheet';
          var subPayload = Object.assign({}, graded, {
            id: 'psub_' + Date.now().toString(36),
            portal: 'parent',
            childId: childObj.id,
            childName: childObj.name,
            childGrade: childObj.grade || '',
            student_name: childObj.name,
            header_student_name: graded.header_student_name || graded.student_name || '',
            detected_topics: graded.detected_topics || [],
            subject: autoSubject,
            title: childObj.name + ' — ' + autoSubject,
            preview_data_url: previewUrl || '',
            createdAt: Date.now()
          });
          if (Array.isArray(subPayload.pages) && subPayload.pages[0] && previewUrl) {
            subPayload.pages[0].preview_data_url = previewUrl;
          }

          submissions.unshift(subPayload);
          showActiveResult(subPayload);
          renderHistory();
          $('#parentAnsFile').value = '';
          if ($('#parentAnsName')) $('#parentAnsName').textContent = 'Drop or choose answer sheet';
          if ($('#parentQpFile')) $('#parentQpFile').value = '';
          if ($('#parentQpName')) $('#parentQpName').textContent = '+ Attach question paper (PDF or Image)';

          await fb.saveSubmission(subPayload);
          if (!graded.api_key_needed) {
            var nextUsage = await fb.incrementMonthlyUsage();
            if (nextUsage) usage = nextUsage;
            if (graded.telemetry) {
              fb.logGenerationCost({
                id: 'cost_sub_' + subPayload.id,
                submissionId: subPayload.id,
                type: 'red_pen',
                portal: 'parent',
                modelOrVoice: graded.telemetry.model_used || 'gemini-flash-latest',
                promptTokens: graded.telemetry.prompt_tokens || 0,
                candidateTokens: graded.telemetry.candidate_tokens || 0,
                totalTokens: graded.telemetry.total_tokens || 0,
                costUsd: parseFloat(String(graded.telemetry.cost_usd || '0').replace('$', '')) || 0,
                latencySec: graded.telemetry.latency_sec || 0
              }).catch(function () {});
            }
          }
          updateQuotaUi();
        } catch (err) {
          errEl.textContent = err.message || 'Worksheet grading failed.';
          errEl.hidden = false;
        } finally {
          btn.disabled = usage.sheetsCount >= usage.limit;
          btn.textContent = 'Mark Child\'s Sheet →';
        }
      });
    }

    function stopParentVoice() {
      if (currentAudio) {
        try {
          currentAudio.pause();
          currentAudio.currentTime = 0;
        } catch (_) {}
        currentAudio = null;
      }
      if ('speechSynthesis' in window) {
        try { window.speechSynthesis.cancel(); } catch (_) {}
      }
      if ($('#parentSpeakBtn')) {
        $('#parentSpeakBtn').disabled = false;
        $('#parentSpeakBtn').textContent = '🔊 Play Voice Feedback';
      }
      if ($('#parentStopVoiceBtn')) $('#parentStopVoiceBtn').hidden = true;
    }

    if ($('#parentStopVoiceBtn')) {
      $('#parentStopVoiceBtn').addEventListener('click', stopParentVoice);
    }

    if ($('#parentVoiceSelect')) {
      $('#parentVoiceSelect').addEventListener('change', function () {
        stopParentVoice();
        if (activeResult) showActiveResult(activeResult);
      });
    }

    if ($('#parentSpeakBtn')) {
      $('#parentSpeakBtn').addEventListener('click', async function () {
        if (!activeResult) return;
        var voice = ($('#parentVoiceSelect') && $('#parentVoiceSelect').value) || 'en-male';
        var lang = voice.split('-')[0] || 'en';
        var text = lang === 'hi' ? (activeResult.voice_script_hi || activeResult.summary)
          : lang === 'mr' ? (activeResult.voice_script_mr || activeResult.summary)
          : (activeResult.voice_script || activeResult.summary);
        if (!text) return;
        var btn = this;
        var stopBtn = $('#parentStopVoiceBtn');
        stopParentVoice();
        btn.disabled = true;
        btn.textContent = 'Loading voice…';
        if (stopBtn) stopBtn.hidden = false;
        try {
          var res = await fb.authFetch('/api/tts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: text, language: lang, voice_name: voice, portal: 'parent' })
          });
          var data = await res.json();
          if (data && data.telemetry) {
            fb.logGenerationCost({
              type: 'voice',
              portal: 'parent',
              modelOrVoice: data.telemetry.voice || voice,
              chars: data.telemetry.chars || text.length,
              costUsd: parseFloat(String(data.telemetry.cost_usd || '0').replace('$', '')) || 0,
              latencySec: data.telemetry.latency_sec || 0,
              cached: Boolean(data.telemetry.cached)
            }).catch(function () {});
          }
          if (data && data.audio_base64) {
            currentAudio = new Audio('data:' + (data.mime_type || 'audio/mp3') + ';base64,' + data.audio_base64);
            btn.textContent = '🔊 Playing…';
            currentAudio.onended = stopParentVoice;
            currentAudio.onerror = stopParentVoice;
            await currentAudio.play();
          } else if ('speechSynthesis' in window) {
            window.speechSynthesis.cancel();
            var utter = new SpeechSynthesisUtterance(text);
            btn.textContent = '🔊 Playing…';
            utter.onend = stopParentVoice;
            utter.onerror = stopParentVoice;
            window.speechSynthesis.speak(utter);
          } else {
            stopParentVoice();
          }
        } catch (_) {
          if ('speechSynthesis' in window) {
            window.speechSynthesis.cancel();
            var utterFb = new SpeechSynthesisUtterance(text);
            btn.textContent = '🔊 Playing…';
            utterFb.onend = stopParentVoice;
            utterFb.onerror = stopParentVoice;
            window.speechSynthesis.speak(utterFb);
          } else {
            stopParentVoice();
          }
        }
      });
    }

    if ($('#parentAskForm')) {
      $('#parentAskForm').addEventListener('submit', async function (e) {
        e.preventDefault();
        if (!activeResult) return;
        var q = ($('#parentAskInput') && $('#parentAskInput').value || '').trim();
        if (!q) return;
        var replyEl = $('#parentAskReply');
        var btn = $('#parentAskBtn');
        var voice = ($('#parentVoiceSelect') && $('#parentVoiceSelect').value) || 'en-male';
        var lang = voice.split('-')[0] || 'en';
        btn.disabled = true;
        replyEl.textContent = 'Thinking like a teacher…';
        replyEl.hidden = false;
        try {
          var res = await fb.authFetch('/api/ask-teacher', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ user_query: q, worksheet_context: activeResult, language: lang })
          });
          var data = await res.json();
          if (data && data.telemetry) {
            fb.logGenerationCost({
              type: 'ask_teacher',
              portal: 'parent',
              modelOrVoice: data.telemetry.model_used || 'gemini-flash',
              promptTokens: data.telemetry.prompt_tokens || 0,
              candidateTokens: data.telemetry.candidate_tokens || 0,
              totalTokens: data.telemetry.total_tokens || 0,
              costUsd: parseFloat(String(data.telemetry.cost_usd || '0').replace('$', '')) || 0
            }).catch(function () {});
          }
          replyEl.textContent = (data && (data.reply || data.answer || data.response)) || 'Try reviewing the circled steps together.';
          $('#parentAskInput').value = '';
        } catch (err) {
          replyEl.textContent = 'Could not reach Teacher Q&A right now.';
        } finally {
          btn.disabled = false;
        }
      });
    }

    await refreshAll();
  }

  /* ---------------- Super Admin Portal ---------------- */
  var _adminDone = false;
  async function initAdmin() {
    if (_adminDone) return;
    _adminDone = true;
    var fb = fbReady();
    if (!fb) return;
    var user = await fb.requireAuth('login.html');
    if (!user) return;

    if (!fb.isSuperAdmin(user)) {
      if ($('#adminContent')) $('#adminContent').hidden = true;
      if ($('#adminDenied')) $('#adminDenied').hidden = false;
      if ($('#adminDeniedUser')) $('#adminDeniedUser').textContent = 'Currently signed in as: ' + (user.email || user.uid);
      return;
    }

    if ($('#adminDenied')) $('#adminDenied').hidden = true;
    if ($('#adminContent')) $('#adminContent').hidden = false;

    function renderOverview(data) {
      var m = data.metrics || {};
      var users = data.users || [];
      var inqs = data.inquiries || [];
      if ($('#kpiTotalUsers')) $('#kpiTotalUsers').textContent = String(m.total_users || 0);
      if ($('#kpiUsersSubmitted')) $('#kpiUsersSubmitted').textContent = String(m.users_submitted_sheets || 0);
      if ($('#kpiTotalSubmissions')) $('#kpiTotalSubmissions').textContent = String(m.total_submissions || 0);
      if ($('#kpiInquiries')) $('#kpiInquiries').textContent = String(inqs.length || 0);
      if ($('#bdTeachers')) $('#bdTeachers').textContent = String(m.teachers_count || 0);
      if ($('#bdParents')) $('#bdParents').textContent = String(m.parents_count || 0);
      if ($('#bdAssessments')) $('#bdAssessments').textContent = String(m.total_assessments || 0);
      var rate = m.total_users ? Math.round(((m.users_submitted_sheets || 0) / m.total_users) * 100) : 0;
      if ($('#bdActivation')) $('#bdActivation').textContent = rate + '%';

      if ($('#adminInquiriesTable')) {
        $('#adminInquiriesTable').innerHTML = inqs.length ? '<table class="register" style="min-width:720px;font-family:var(--mono)"><thead><tr><th>School</th><th>Contact</th><th>City / Staff</th><th>Email Sent</th><th>Notes</th></tr></thead><tbody>' +
          inqs.map(function (r) {
            return '<tr><td style="font-size:13px"><strong>' + esc(r.schoolName || '') + '</strong></td>' +
              '<td style="font-family:var(--mono);font-size:12px;text-align:left">' + esc(r.contactName || '') + '<br><span class="muted">' + esc(r.contactEmail || '') + (r.phone ? ' · ' + esc(r.phone) : '') + '</span></td>' +
              '<td style="font-family:var(--mono);font-size:12px">' + esc(r.city || '-') + '<br>' + esc(r.teacherCount || r.studentCount || '-') + '</td>' +
              '<td style="font-family:var(--mono);font-size:12px">' + (r.emailSent ? '✓ Sent' : 'Saved') + '</td>' +
              '<td style="font-family:var(--mono);font-size:12px;text-align:left">' + esc(r.message || '-') + '</td></tr>';
          }).join('') + '</tbody></table>' : '<div class="card-pad small muted">No school rollout inquiries submitted yet.</div>';
      }

      if ($('#adminUsersTable')) {
        $('#adminUsersTable').innerHTML = users.length ? '<table class="register" style="min-width:720px;font-family:var(--mono)"><thead><tr><th>User</th><th>Role</th><th>School</th><th>Classes</th><th>Assessments</th><th>Sheets Submitted</th></tr></thead><tbody>' +
          users.map(function (u) {
            return '<tr><td style="font-size:13px"><strong>' + esc(u.name || u.email || u.uid) + '</strong><br><span class="tiny muted">' + esc(u.email || u.uid) + '</span></td>' +
              '<td style="font-family:var(--mono);font-size:12px">' + esc(u.role || 'teacher') + '</td>' +
              '<td style="font-family:var(--mono);font-size:12px">' + esc(u.schoolName || '-') + '</td>' +
              '<td style="font-family:var(--mono);font-size:14px">' + (u.classesCount || 0) + '</td>' +
              '<td style="font-family:var(--mono);font-size:14px">' + (u.assessmentsCount || 0) + '</td>' +
              '<td class="total" style="font-family:var(--mono);font-size:14px">' + (u.submissionsCount || 0) + '</td></tr>';
          }).join('') + '</tbody></table>' : '<div class="card-pad small muted">No users found yet.</div>';
      }

      var cs = data.cost_summary || {};
      var logs = data.generation_logs || [];
      var inrRate = 85;
      var fmtUsd = function (v) { return '$' + Number(v || 0).toFixed(4); };
      var fmtInr = function (v) { return '₹' + (Number(v || 0) * inrRate).toFixed(2); };
      if ($('#kpiCostRedPen')) $('#kpiCostRedPen').textContent = fmtUsd(cs.red_pen_usd);
      if ($('#kpiCostRedPenSub')) $('#kpiCostRedPenSub').textContent = 'Red-Pen (' + (cs.red_pen_calls || 0) + ' calls · ' + Number(cs.red_pen_tokens || 0).toLocaleString() + ' tok · ' + fmtInr(cs.red_pen_usd) + ')';
      if ($('#kpiCostVoice')) $('#kpiCostVoice').textContent = fmtUsd(cs.voice_usd);
      if ($('#kpiCostVoiceSub')) $('#kpiCostVoiceSub').textContent = 'Voice (' + (cs.voice_calls || 0) + ' clips · ' + Number(cs.voice_chars || 0).toLocaleString() + ' chars · ' + (cs.voice_cache_hits || 0) + ' cached)';
      if ($('#kpiCostAsk')) $('#kpiCostAsk').textContent = fmtUsd(cs.ask_usd);
      if ($('#kpiCostAskSub')) $('#kpiCostAskSub').textContent = 'Ask Teacher (' + (cs.ask_calls || 0) + ' turns · ' + Number(cs.ask_tokens || 0).toLocaleString() + ' tok)';
      if ($('#kpiCostTotal')) $('#kpiCostTotal').textContent = fmtUsd(cs.total_usd);
      if ($('#kpiCostTotalSub')) $('#kpiCostTotalSub').textContent = 'Total Spend (~' + fmtInr(cs.total_usd) + ')';

      if ($('#adminCostsTable')) {
        $('#adminCostsTable').innerHTML = logs.length ? '<table class="register" style="min-width:760px;font-family:var(--mono)"><thead><tr><th>Time</th><th>User</th><th>Type</th><th>Model / Voice</th><th>Tokens / Chars</th><th>Latency</th><th>Cost</th></tr></thead><tbody>' +
          logs.map(function (g) {
            var typeLabel = g.type === 'voice' ? '🔊 Voice' : (g.type === 'ask_teacher' ? '💬 Q&A' : '✍️ Red-Pen');
            var usageTxt = g.type === 'voice' ? (Number(g.chars || 0).toLocaleString() + ' chars' + (g.cached ? ' (cached)' : '')) : (Number(g.totalTokens || 0).toLocaleString() + ' tok');
            var costVal = Number(g.costUsd || 0);
            return '<tr><td style="font-size:11px">' + esc((g.createdAt || '').replace('T', ' ').slice(0, 19)) + '</td>' +
              '<td style="font-family:var(--mono);font-size:12px;text-align:left">' + esc(g.userEmail || g.uid || '-') + '<br><span class="tiny muted">' + esc(g.portal || '') + '</span></td>' +
              '<td style="font-family:var(--mono);font-size:12px">' + typeLabel + '</td>' +
              '<td style="font-family:var(--mono);font-size:12px">' + esc(g.modelOrVoice || '-') + '</td>' +
              '<td style="font-family:var(--mono);font-size:12px">' + esc(usageTxt) + '</td>' +
              '<td style="font-family:var(--mono);font-size:12px">' + (g.latencySec ? (g.latencySec + 's') : '-') + '</td>' +
              '<td class="total" style="font-family:var(--mono);font-size:12px">$' + costVal.toFixed(6) + ' <span class="tiny muted">(' + fmtInr(costVal) + ')</span></td></tr>';
          }).join('') + '</tbody></table>' : '<div class="card-pad small muted">No AI generation cost logs recorded yet.</div>';
      }
    }

    async function loadAdminData() {
      var usedServer = false;
      try {
        var res = await fb.authFetch('/api/admin/overview');
        if (res.ok) {
          var payload = await res.json();
          if (payload && payload.admin_sdk_configured) {
            if ($('#adminSdkNotice')) $('#adminSdkNotice').hidden = true;
            renderOverview(payload);
            usedServer = true;
          }
        }
      } catch (_) {}

      if (!usedServer) {
        if ($('#adminSdkNotice')) $('#adminSdkNotice').hidden = false;
        try {
          var fsData = await fb.loadAdminAnalytics();
          renderOverview(fsData);
        } catch (err) {
          if ($('#adminUsersTable')) $('#adminUsersTable').innerHTML = '<div class="card-pad small issue">' + esc(err.message || 'Could not load admin analytics.') + '</div>';
        }
      }
    }

    if ($('#refreshAdminBtn')) $('#refreshAdminBtn').addEventListener('click', loadAdminData);

    if ($('#bulkTeacherForm')) {
      $('#bulkTeacherForm').addEventListener('submit', async function (e) {
        e.preventDefault();
        var errEl = $('#bulkTeacherErr');
        var resBox = $('#bulkTeacherResult');
        errEl.hidden = true;
        resBox.hidden = true;

        var school = ($('#bulkSchoolName') && $('#bulkSchoolName').value || '').trim();
        var raw = ($('#bulkTeacherLines') && $('#bulkTeacherLines').value || '').trim();
        var teachers = raw.split(/\r?\n/).map(function (line) {
          var parts = line.split(',').map(function (s) { return s.trim(); });
          return { name: parts[0] || '', email: parts[1] || '', password: parts[2] || '' };
        }).filter(function (t) { return t.email || t.name; });

        if (!school || !teachers.length) {
          errEl.textContent = 'Enter a school name and at least one "Name, email" line.';
          errEl.hidden = false;
          return;
        }
        var btn = $('#bulkCreateBtn');
        btn.disabled = true;
        btn.textContent = 'Provisioning…';
        try {
          var res = await fb.authFetch('/api/admin/bulk-teachers', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ school_name: school, teachers: teachers })
          });
          var data = await res.json();
          if (!res.ok) throw new Error((data && data.detail) || 'Bulk provisioning failed.');
          resBox.innerHTML = '<strong>Created ' + data.createdCount + ' / ' + data.totalRequested + ' accounts for ' + esc(data.schoolName) + ':</strong>' +
            (data.results || []).map(function (r) {
              return '<div class="tiny">' + (r.status === 'created'
                ? ('✓ ' + esc(r.name) + ' (' + esc(r.email) + ') · Temp password: <code>' + esc(r.tempPassword) + '</code>')
                : ('✗ ' + esc(r.email || r.name) + ': ' + esc(r.detail))) + '</div>';
            }).join('');
          resBox.hidden = false;
          await loadAdminData();
        } catch (err) {
          errEl.textContent = err.message || 'Bulk creation failed.';
          errEl.hidden = false;
        } finally {
          btn.disabled = false;
          btn.textContent = 'Create Teacher Accounts →';
        }
      });
    }

    await loadAdminData();
  }

  var pages = { home: initHome, demo: initDemo, login: initLogin, classes: initClasses, students: initStudents, assessment: initAssessment, results: initResults, reports: initReports, parents: initParents, admin: initAdmin };
  window.InkGrade = { initHome: initHome, initParents: initParents, initAdmin: initAdmin };
  var page = document.body.dataset.page;
  if (pages[page]) pages[page]();
})();
