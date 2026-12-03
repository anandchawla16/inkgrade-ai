/* InkGrade — Firebase Auth + Cloud Firestore Application Logic
 * All classes, student rosters, assessments, and results persist in
 * Cloud Firestore under /users/{uid}/... (no browser localStorage).
 */
(function () {
  'use strict';

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); };

  var DEFAULT_CLASSES = [
    { id: '7b', name: '7B', grade: 'Grade 7', subject: 'Math', tests: 6, note: 'Fractions Quiz · 2 sheets to check' },
    { id: '7a', name: '7A', grade: 'Grade 7', subject: 'Math', tests: 6, note: 'All marked' },
    { id: '6a', name: '6A', grade: 'Grade 6', subject: 'Hindi', tests: 4, note: 'Dictation Ch. 4 · report ready' }
  ];
  var DEFAULT_STUDENTS = {
    '7b': [
      { roll: '01', name: 'Aarav Mehta', email: 'mehta.family@example.com' },
      { roll: '02', name: 'Alex Miller', email: '' },
      { roll: '03', name: 'Diya Kulkarni', email: 'kulkarni.r@example.com' },
      { roll: '04', name: 'Ishaan Rao', email: '' },
      { roll: '05', name: 'Kabir Shah', email: 'shah.home@example.com' },
      { roll: '06', name: 'Meera Iyer', email: '' }
    ]
  };
  var DEFAULT_COUNTS = { '7b': 6, '7a': 32, '6a': 31 };

  var DEFAULT_RESULTS_ROWS = [
    ['Aarav Mehta', 'x', 'v', 'v', 'v', 'x'],
    ['Alex Miller', 'x', 'v', 'v', 'x', 'x'],
    ['Diya Kulkarni', 'v', 'v', 'v', 'v', 'v'],
    ['Ishaan Rao', 'x', 'v', 'v', 'v', 'v'],
    ['Kabir Shah', 'v', 'v', 'x', 'v', 'x'],
    ['Meera Iyer', 'x', 'v', 'v', 'v', 'v']
  ];
  var DEFAULT_UNNAMED = [
    { id: 'u1', scrawl: 'N… P~tel', hint: 'Looks like “Naina Patel”', guess: 'Naina Patel', marks: ['x', 'v', 'v', 'v', 'x'] },
    { id: 'u2', scrawl: '(name torn off)', hint: 'No name on page 1', guess: '', marks: ['v', 'v', 'v', 'x', 'v'] }
  ];

  // In-memory cache for current page lifecycle (backed by Firestore, never localStorage)
  var mem = {
    classes: null,
    studentsByClass: {},
    currentClassId: '7b'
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
      await fb.ensureStarterWorkspace(DEFAULT_CLASSES, DEFAULT_STUDENTS);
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

  /* ---------------- Demo (Public Landing Demo) ---------------- */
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

    function render() {
      var cur = data[picked];
      $('#samples').innerHTML = data.map(function (d, i) {
        return '<button type="button" class="sample" data-i="' + i + '" aria-pressed="' + (i === picked) + '"><span style="display:block;font-weight:600">' + esc(d.title) + '</span><span class="small muted" style="display:block;margin-top:4px">' + esc(d.meta) + '</span></button>';
      }).join('');
      $('#stuName').textContent = cur.student;
      $('#stuScore').textContent = cur.score;
      $('#stuScore').hidden = stage !== 'done';
      $('#lines').innerHTML = cur.qs.map(function (q) {
        return '<div class="qline"><span class="p">' + esc(q[0]) + '</span><span class="a">' + esc(q[1]) + '</span><span class="m">' + (stage === 'done' ? esc(q[2]) : '') + '</span></div>';
      }).join('');
      $('#steps').innerHTML = labels.map(function (l, i) {
        return '<div class="progress-step' + (i <= step ? ' on' : '') + '"><span class="dot">' + (i < step ? '✓' : i === step ? '●' : '○') + '</span><span>' + esc(l) + '</span></div>';
      }).join('');
      $('#panelPick').hidden = stage !== 'pick';
      $('#panelMarking').hidden = stage !== 'marking';
      $('#panelDone').hidden = stage !== 'done';
      $('#startBtn').hidden = stage !== 'pick';
      $('#againBtn').hidden = stage !== 'done';
      $('#fbName').textContent = cur.student;
      $('#fbText').textContent = cur.summary;
      $('#fbTopic').textContent = cur.topic;

      var canvasBtn = $('#canvasReviewBtn');
      if (!canvasBtn && $('#panelDone')) {
        canvasBtn = document.createElement('a');
        canvasBtn.id = 'canvasReviewBtn';
        canvasBtn.className = 'btn btn-outline-light';
        canvasBtn.style.marginTop = '8px';
        canvasBtn.style.width = '100%';
        canvasBtn.style.textAlign = 'center';
        canvasBtn.style.textDecoration = 'none';
        canvasBtn.style.fontSize = '13px';
        canvasBtn.textContent = '🔍 Inspect in Spatial Canvas Reviewer →';
        $('#panelDone').querySelector('.card-navy').appendChild(canvasBtn);
      }
      if (canvasBtn) {
        canvasBtn.href = 'viewer.html?sample=' + encodeURIComponent(cur.id);
      }
    }

    $('#samples').addEventListener('click', function (e) {
      var b = e.target.closest('.sample'); if (!b) return;
      clearInterval(timer); picked = +b.dataset.i; stage = 'pick'; step = 0; render();
    });
    $('#startBtn').addEventListener('click', function () {
      stage = 'marking'; step = 0; render();
      timer = setInterval(function () {
        step++;
        if (step >= labels.length) { clearInterval(timer); stage = 'done'; }
        render();
      }, 550);
    });
    $('#againBtn').addEventListener('click', function () { picked = (picked + 1) % data.length; stage = 'pick'; step = 0; render(); });
    $('#own').addEventListener('change', function () {
      var file = this.files && this.files[0];
      if (file) {
        $('#ownNote').innerHTML = 'Photo selected: <strong>' + esc(file.name) + '</strong>. Press <b>2 · Mark this sheet</b> to evaluate with Gemini!';
        $('#ownNote').hidden = false;
        $('#startBtn').onclick = function () {
          stage = 'marking'; step = 0; render();
          var formData = new FormData();
          formData.append('files', file);
          var doFetch = (window.InkGradeFirebase && window.InkGradeFirebase.authFetch) ? window.InkGradeFirebase.authFetch : fetch;
          doFetch('/api/grade', { method: 'POST', body: formData })
            .then(function (res) { return res.json(); })
            .then(function (result) {
              clearInterval(timer);
              stage = 'done';
              var customQs = [];
              if (result.annotations && result.annotations.length) {
                result.annotations.forEach(function (ann, idx) {
                  customQs.push(['Q' + (ann.question_number || (idx + 1)), ann.student_answer || ann.extracted_text || 'Work', (ann.status === 'correct' ? '✓' : '✗ → ' + (ann.expected_answer || 'Check'))]);
                });
              } else {
                customQs = [['1. Worksheet Analysis', 'Evaluated', '✓']];
              }
              data.push({
                id: result.pages && result.pages[0] ? result.pages[0].image_url : 'user_math_photo.jpg',
                title: '📷 Uploaded: ' + file.name,
                meta: (result.subject || 'Custom') + ' · ' + (result.overall_score || 'Marked'),
                student: result.student_name || 'Student',
                score: result.overall_score || 'Marked',
                topic: 'Custom Exam',
                summary: result.summary || 'Exam processed with Gemini spatial vision.',
                qs: customQs
              });
              picked = data.length - 1;
              render();
            })
            .catch(function () {
              clearInterval(timer);
              stage = 'done';
              render();
            });
        };
      }
    });
    render();
  }

  /* ---------------- Login (Firebase Auth Only) ---------------- */
  function initLogin() {
    var mode = location.hash === '#signup' ? 'up' : 'in';
    var fb = fbReady();

    function render() {
      var up = mode === 'up';
      $('#tabIn').setAttribute('aria-selected', String(!up));
      $('#tabUp').setAttribute('aria-selected', String(up));
      $('#nameField').hidden = !up;
      $('#forgot').hidden = up;
      $('#authCta').textContent = up ? 'Create my account →' : 'Sign in →';
      $('#pw').setAttribute('autocomplete', up ? 'new-password' : 'current-password');
    }

    if (fb) {
      fb.init().then(function (info) {
        var notice = $('#firebaseNotice');
        if (!info.enabled && notice) {
          notice.textContent = 'Firebase SDK is not configured. Check static/assets/firebase-config.js.';
          notice.hidden = false;
        } else if (info.enabled && info.user) {
          location.replace('classes.html');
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
      var op = mode === 'up' ? fb.signUpEmail(nm, em, pw) : fb.signInEmail(em, pw);
      op.then(function () {
        location.href = 'classes.html';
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
        fb.signInGoogle().then(function () {
          location.href = 'classes.html';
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
        return '<div class="class-card" style="position:relative">' +
          '<button type="button" class="btn-del" data-del-class="' + esc(c.id) + '" title="Delete class ' + esc(c.name) + '" aria-label="Delete class ' + esc(c.name) + '" style="position:absolute;top:10px;right:10px;z-index:2">✕</button>' +
          '<a href="students.html?class=' + encodeURIComponent(c.id) + '" style="display:flex;flex:1;text-decoration:none;color:inherit">' +
          '<span class="spine" aria-hidden="true"></span><span class="body">' +
          '<span class="label muted">' + esc(c.grade) + ' · ' + esc(c.subject) + '</span>' +
          '<span class="name">' + esc(c.name) + '</span>' +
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
    var id = getQueryParam('class') || prefs.currentClassId || (allClasses[0] && allClasses[0].id) || '7b';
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
      resetBtn.addEventListener('click', async function () {
        var defaultList = (DEFAULT_STUDENTS[id] || DEFAULT_STUDENTS['7b']).map(function (s) { return Object.assign({}, s); });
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
    var topics = ['Adding unlike fractions', 'Subtracting fractions', 'Multiplying fractions', 'Dividing fractions', 'Simplifying', 'Word problems'];
    var qs = [
      { marks: 1, topic: 'Adding unlike fractions' }, { marks: 1, topic: 'Multiplying fractions' }, { marks: 1, topic: 'Simplifying' },
      { marks: 1, topic: 'Subtracting fractions' }, { marks: 1, topic: 'Dividing fractions' }
    ];
    var files = [{ name: '7B_stack_scan.pdf', pages: 48 }];

    function renderQs() {
      $('#questions').innerHTML = qs.map(function (q, i) {
        return '<div class="q-row"><span class="qn">Q' + (i + 1) + '</span>' +
          '<label class="sr-only" for="qm' + i + '">Marks for Q' + (i + 1) + '</label><input id="qm' + i + '" data-i="' + i + '" data-k="marks" class="input" type="number" min="0" value="' + q.marks + '" style="min-height:40px;width:70px">' +
          '<label class="sr-only" for="qt' + i + '">Topic for Q' + (i + 1) + '</label><select id="qt' + i + '" data-i="' + i + '" data-k="topic" class="input tag" style="min-height:40px;width:auto">' +
          topics.map(function (t) { return '<option' + (t === q.topic ? ' selected' : '') + '>' + esc(t) + '</option>'; }).join('') + '</select></div>';
      }).join('');
    }
    function renderFiles() {
      var pages = files.reduce(function (t, f) { return t + f.pages; }, 0);
      $('#fileList').innerHTML = files.map(function (f) { return '<span class="file-row"><span>' + esc(f.name) + '</span><span style="color:#C9CEE0">' + f.pages + (f.pages === 1 ? ' page' : ' pages') + '</span></span>'; }).join('');
      $('#markBtn').textContent = 'Mark ' + pages + ' pages →';
    }
    $('#questions').addEventListener('change', function (e) {
      var el = e.target; if (!el.dataset.k) return;
      qs[+el.dataset.i][el.dataset.k] = el.dataset.k === 'marks' ? +el.value : el.value;
    });
    $('#addQ').addEventListener('click', function () { qs.push({ marks: 1, topic: topics[0] }); renderQs(); });

    var input = $('#sheets');
    wireDrop($('#sheetDrop'), input);
    input.addEventListener('files', function (e) {
      Array.prototype.forEach.call(e.detail || [], function (f) {
        if (!/\.(pdf|jpe?g|png)$/i.test(f.name)) return;
        files.push({ name: f.name, pages: 1 });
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
        box.innerHTML = '<span class="small muted">No saved assessments yet. Click “Mark pages →” on the right to save your first assessment to Firebase.</span>';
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
      if (markBtn) { markBtn.disabled = true; markBtn.textContent = 'Saving…'; }
      var classId = $('#ac') ? $('#ac').value : '7b';
      var stuList = cleanStudentList(await fb.loadStudents(classId) || []);
      var qLen = qs.length || 5;
      var initialRows = (stuList.length ? stuList : DEFAULT_STUDENTS['7b']).map(function (s, idx) {
        var base = DEFAULT_RESULTS_ROWS[idx] ? DEFAULT_RESULTS_ROWS[idx].slice(1) : [];
        var marks = [];
        for (var qi = 0; qi < qLen; qi++) {
          marks.push(base[qi] || (qi % 3 === 0 ? 'x' : 'v'));
        }
        return { student: s.name, marks: marks };
      });

      var payload = {
        title: $('#at').value || 'Fractions Quiz',
        classId: classId,
        date: $('#ad') ? $('#ad').value : '2026-11-27',
        questions: qs,
        files: files,
        resultsRows: initialRows,
        unnamedSheets: DEFAULT_UNNAMED.map(function (u) {
          var uMarks = [];
          for (var qi = 0; qi < qLen; qi++) uMarks.push((u.marks && u.marks[qi]) || 'v');
          return Object.assign({}, u, { marks: uMarks });
        })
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
      var classId = (allClasses[0] && allClasses[0].id) || '7b';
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
        resultsRows: (stuList.length ? stuList : DEFAULT_STUDENTS['7b']).map(function (s, idx) {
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
    var classRoster = await fb.loadStudents(activeAssessment.classId || '7b') || [];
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

      $('#register').innerHTML = rows.map(function (r, ri) {
        var marks = r.slice(1, qCount + 1);
        while (marks.length < qCount) marks.push('v');
        var total = marks.filter(function (m) { return m === 'v'; }).length;
        var sampleKey = ri === 0 ? 'user_math_photo.jpg' : ri === 2 ? 'roll37_class9' : ri === 1 ? 'math_grade7_algebra.png' : 'english_grade5_grammar.png';
        return '<tr><td>' + esc(r[0]) + '</td>' + marks.map(function (m, qi) {
          return '<td class="' + (m === 'v' ? '' : 'x') + '"><button type="button" data-r="' + ri + '" data-q="' + (qi + 1) + '" aria-label="' + esc(r[0]) + ' Q' + (qi + 1) + ': ' + (m === 'v' ? 'right' : 'wrong') + '. Click to change." style="border:0;background:none;font:inherit;color:inherit;cursor:pointer;min-width:36px;min-height:40px">' + (m === 'v' ? '✓' : '✗') + '</button></td>';
        }).join('') + '<td class="total">' + total + '</td><td class="link"><a href="viewer.html?sample=' + sampleKey + '" title="Open Spatial Canvas with Red Pen Annotations">sheet ✍️</a></td></tr>';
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
      var classId = fc ? fc.value : (classList[0] && classList[0].id) || '7b';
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
      if ($('#kpiSupport')) $('#kpiSupport').innerHTML = needSupport.length + ' <span style="font-size:18px">students</span>';

      $('#topics').innerHTML = topicList.map(function (t) {
        return '<div class="stack gap-6"><div class="row between small"><span>' + esc(t[0]) + '</span><span style="font-weight:600">' + t[1] + '%</span></div>' +
          '<div class="bar" role="img" aria-label="' + esc(t[0]) + ': ' + t[1] + ' percent mastered"><span class="' + (t[1] < 50 ? 'low' : '') + '" style="width:' + t[1] + '%"></span></div></div>';
      }).join('');

      var cols = topicList.map(function (t) { return t[0]; });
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

  var pages = { demo: initDemo, login: initLogin, classes: initClasses, students: initStudents, assessment: initAssessment, results: initResults, reports: initReports };
  var page = document.body.dataset.page;
  if (pages[page]) pages[page]();
})();
