/* InkGrade front-end prototype.
   Everything runs in the browser. Data is kept in localStorage so it carries across pages.
   Swap the functions marked "BACKEND" for real API calls when you connect a server. */
(function () {
  'use strict';

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); };

  var store = {
    get: function (k, fallback) { try { var v = localStorage.getItem('inkgrade.' + k); return v ? JSON.parse(v) : fallback; } catch (e) { return fallback; } },
    set: function (k, v) { try { localStorage.setItem('inkgrade.' + k, JSON.stringify(v)); } catch (e) { /* storage unavailable */ } }
  };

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

  function classes() { return store.get('classes', DEFAULT_CLASSES); }

  function studentsOf(id) {
    var all = store.get('students', null);
    if (!all) {
      all = JSON.parse(JSON.stringify(DEFAULT_STUDENTS));
      store.set('students', all);
    }
    var list = all[id] || (DEFAULT_STUDENTS[id] ? JSON.parse(JSON.stringify(DEFAULT_STUDENTS[id])) : []);
    var cleaned = cleanStudentList(list);
    if (cleaned.length !== list.length) {
      all[id] = cleaned;
      store.set('students', all);
    }
    return cleaned;
  }

  function saveStudents(id, list) {
    var all = store.get('students', null);
    if (!all) {
      all = JSON.parse(JSON.stringify(DEFAULT_STUDENTS));
    }
    all[id] = cleanStudentList(list);
    store.set('students', all);
  }
  function currentClassId() { var m = location.search.match(/[?&]class=([^&]+)/); return m ? decodeURIComponent(m[1]) : (store.get('currentClass', '7b')); }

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

  /* ---------------- Demo ---------------- */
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

      // Update link to full spatial canvas reviewer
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
        $('#ownNote').innerHTML = 'Photo selected: <strong>' + esc(file.name) + '</strong>. Press <b>2 · Mark this sheet</b> to evaluate with Gemini 2.5 Flash!';
        $('#ownNote').hidden = false;
        // Point start button to live grading if user uploaded custom
        $('#startBtn').onclick = function () {
          stage = 'marking'; step = 0; render();
          var formData = new FormData();
          formData.append('files', file);
          fetch('/api/grade', { method: 'POST', body: formData })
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
                summary: result.summary || 'Exam processed with Gemini 2.5 Flash spatial vision.',
                qs: customQs
              });
              picked = data.length - 1;
              render();
            })
            .catch(function (err) {
              clearInterval(timer);
              stage = 'done';
              render();
            });
        };
      }
    });
    render();
  }

  /* ---------------- Login ---------------- */
  function initLogin() {
    var mode = location.hash === '#signup' ? 'up' : 'in';
    function render() {
      var up = mode === 'up';
      $('#tabIn').setAttribute('aria-selected', String(!up));
      $('#tabUp').setAttribute('aria-selected', String(up));
      $('#nameField').hidden = !up;
      $('#forgot').hidden = up;
      $('#authCta').textContent = up ? 'Create my account →' : 'Sign in →';
      $('#pw').setAttribute('autocomplete', up ? 'new-password' : 'current-password');
    }
    $('#tabIn').addEventListener('click', function () { mode = 'in'; render(); });
    $('#tabUp').addEventListener('click', function () { mode = 'up'; render(); });
    $('#authForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var em = $('#em').value.trim(), pw = $('#pw').value, err = $('#formError');
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) { err.textContent = 'Please enter a valid email address.'; err.hidden = false; $('#em').focus(); return; }
      if (pw.length < 6) { err.textContent = 'Password must be at least 6 characters.'; err.hidden = false; $('#pw').focus(); return; }
      err.hidden = true;
      // BACKEND: call your auth endpoint (e.g. Firebase Auth / Supabase) here.
      location.href = 'classes.html';
    });
    // BACKEND: replace with Google OAuth sign-in.
    render();
  }

  /* ---------------- Classes ---------------- */
  function initClasses() {
    function render() {
      $('#classGrid').innerHTML = classes().map(function (c) {
        var stu = studentsOf(c.id);
        var n = stu ? stu.length : (DEFAULT_COUNTS[c.id] || 0);
        return '<a class="class-card" href="students.html?class=' + encodeURIComponent(c.id) + '"><span class="spine" aria-hidden="true"></span><span class="body">' +
          '<span class="label muted">' + esc(c.grade) + ' · ' + esc(c.subject) + '</span>' +
          '<span class="name">' + esc(c.name) + '</span>' +
          '<span class="row between small" style="margin-top:auto"><span>' + n + ' students</span><span>' + (c.tests || 0) + ' assessments</span></span>' +
          '<span class="small red">' + esc(c.note || '') + '</span></span></a>';
      }).join('');
    }
    var form = $('#classForm');
    $('#openForm').addEventListener('click', function () { form.hidden = false; $('#cn').focus(); });
    $('#closeForm').addEventListener('click', function () { form.hidden = true; });
    $('#createClass').addEventListener('submit', function (e) {
      e.preventDefault();
      var name = $('#cn').value.trim(); if (!name) { $('#cn').focus(); return; }
      var id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + Date.now().toString(36);
      var list = classes(); list.unshift({ id: id, name: name, grade: $('#cg').value, subject: $('#cs').value, tests: 0, note: 'Add students to begin →' });
      store.set('classes', list);
      location.href = 'students.html?class=' + encodeURIComponent(id);
    });
    render();
  }

  /* ---------------- Students ---------------- */
  function initStudents() {
    var id = currentClassId(); store.set('currentClass', id);
    var cls = classes().filter(function (c) { return c.id === id; })[0] || classes()[0];
    $('#className').textContent = cls.name + ' ' + cls.subject;
    var pending = [];

    function showNotice(msg) {
      var el = $('#rosterNotice');
      if (!el) return;
      el.textContent = msg;
      el.hidden = false;
      setTimeout(function () { el.hidden = true; }, 4000);
    }

    function render() {
      var list = studentsOf(id);
      $('#studentCount').textContent = list.length;
      $('#roster').innerHTML = list.length ? list.map(function (s) {
        return '<div class="roster-row"><span>' + esc(s.roll) + '</span><span style="font-weight:600">' + esc(s.name) + '</span><span class="muted" style="overflow:hidden;text-overflow:ellipsis">' + esc(s.email || '—') + '</span><span style="text-align:right"><button type="button" class="btn-del" data-del="' + esc(s.roll) + '" title="Remove ' + esc(s.name) + '" aria-label="Delete student">✕</button></span></div>';
      }).join('') : '<div class="small muted" style="padding:16px">No students yet. Add one below or import your class list.</div>';
    }

    $('#roster').addEventListener('click', function (e) {
      var b = e.target.closest('[data-del]');
      if (!b) return;
      var roll = b.dataset.del;
      var curList = studentsOf(id);
      var removed = curList.filter(function (s) { return String(s.roll) === String(roll); })[0];
      var nextList = curList.filter(function (s) { return String(s.roll) !== String(roll); });
      saveStudents(id, nextList);
      showNotice('Removed ' + (removed ? removed.name : 'Roll #' + roll) + ' from roster.');
      render();
    });

    var cleanBtn = $('#cleanJunkBtn');
    if (cleanBtn) {
      cleanBtn.addEventListener('click', function () {
        var before = studentsOf(id).length;
        var cleaned = cleanStudentList(studentsOf(id));
        saveStudents(id, cleaned);
        render();
        var diff = before - cleaned.length;
        showNotice(diff > 0 ? ('✓ Purged ' + diff + ' junk/duplicate student entries.') : '✓ Roster is clean. No junk entries found.');
      });
    }

    var resetBtn = $('#resetRosterBtn');
    if (resetBtn) {
      resetBtn.addEventListener('click', function () {
        var defaultList = (DEFAULT_STUDENTS[id] || DEFAULT_STUDENTS['7b']).map(function (s) { return Object.assign({}, s); });
        saveStudents(id, defaultList);
        render();
        showNotice('✓ Restored ' + cls.name + ' to clean official roster (' + defaultList.length + ' students).');
      });
    }

    var clearBtn = $('#clearAllBtn');
    if (clearBtn) {
      clearBtn.addEventListener('click', function () {
        if (confirm('Clear all students from ' + cls.name + ' roster?')) {
          saveStudents(id, []);
          render();
          showNotice('Roster cleared.');
        }
      });
    }

    $('#addStudent').addEventListener('submit', function (e) {
      e.preventDefault();
      var name = $('#nn').value.trim(); if (!name) { $('#nn').focus(); return; }
      if (isJunkStudent({ name: name })) {
        alert('Please enter a valid student name.');
        $('#nn').focus();
        return;
      }
      var list = studentsOf(id);
      var roll = $('#nr').value.trim() || String(list.length + 1).padStart(2, '0');
      list.push({ roll: roll, name: name, email: '' });
      saveStudents(id, list);
      $('#nr').value = ''; $('#nn').value = ''; $('#nn').focus();
      showNotice('✓ Added ' + name + ' (Roll ' + roll + ')');
      render();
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

    $('#doImport').addEventListener('click', function () {
      var list = studentsOf(id), have = {};
      list.forEach(function (s) { have[s.roll] = true; });
      var added = pending.filter(function (s) { return !have[s.roll]; });
      saveStudents(id, list.concat(added));
      $('#importPreview').hidden = true;
      $('#importDone').hidden = false; $('#importDone').textContent = '✓ ' + added.length + ' students imported into ' + cls.name + '.';
      render();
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

  /* ---------------- Assessment ---------------- */
  function initAssessment() {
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
        files.push({ name: f.name, pages: 1 }); // BACKEND: real page count comes from the server after upload.
      });
      renderFiles();
    });
    $('#key').addEventListener('change', function () { if (this.files[0]) $('#keyName').textContent = '✓ ' + this.files[0].name + ' — replace'; });
    $('#markBtn').addEventListener('click', function () {
      store.set('assessment', { title: $('#at').value, questions: qs });
      // BACKEND: upload files + start grading job here.
    });
    var ac = $('#ac');
    if (ac) {
      ac.innerHTML = classes().map(function (c) {
        var stu = studentsOf(c.id);
        var n = stu ? stu.length : (DEFAULT_COUNTS[c.id] || 0);
        return '<option value="' + esc(c.id) + '">' + esc(c.name) + ' ' + esc(c.subject) + ' · ' + n + ' students</option>';
      }).join('');
    }
    renderQs(); renderFiles();
  }

  /* ---------------- Results ---------------- */
  function initResults() {
    var rows = [
      ['Aarav Mehta', 'x', 'v', 'v', 'v', 'x'], ['Alex Miller', 'x', 'v', 'v', 'x', 'x'], ['Diya Kulkarni', 'v', 'v', 'v', 'v', 'v'],
      ['Ishaan Rao', 'x', 'v', 'v', 'v', 'v'], ['Kabir Shah', 'v', 'v', 'x', 'v', 'x'], ['Meera Iyer', 'x', 'v', 'v', 'v', 'v']
    ];
    var unnamed = [
      { id: 'u1', scrawl: 'N… P~tel', hint: 'Looks like “Naina Patel”', guess: 'Naina Patel', marks: ['x', 'v', 'v', 'v', 'x'] },
      { id: 'u2', scrawl: '(name torn off)', hint: 'No name on page 1', guess: '', marks: ['v', 'v', 'v', 'x', 'v'] }
    ];
    var roster = ['Naina Patel', 'Rohan Das', 'Sara Khan', 'Vivaan Joshi'];

    function render() {
      $('#register').innerHTML = rows.map(function (r, ri) {
        var total = r.slice(1).filter(function (m) { return m === 'v'; }).length;
        var sampleKey = ri === 0 ? 'user_math_photo.jpg' : ri === 2 ? 'roll37_class9' : ri === 1 ? 'math_grade7_algebra.png' : 'english_grade5_grammar.png';
        return '<tr><td>' + esc(r[0]) + '</td>' + r.slice(1).map(function (m, qi) {
          return '<td class="' + (m === 'v' ? '' : 'x') + '"><button type="button" data-r="' + ri + '" data-q="' + (qi + 1) + '" aria-label="' + esc(r[0]) + ' Q' + (qi + 1) + ': ' + (m === 'v' ? 'right' : 'wrong') + '. Click to change." style="border:0;background:none;font:inherit;color:inherit;cursor:pointer;min-width:36px;min-height:40px">' + (m === 'v' ? '✓' : '✗') + '</button></td>';
        }).join('') + '<td class="total">' + total + '</td><td class="link"><a href="viewer.html?sample=' + sampleKey + '" title="Open Spatial Canvas with Red Pen Annotations">sheet ✍️</a></td></tr>';
      }).join('');
      var sum = rows.reduce(function (t, r) { return t + r.slice(1).filter(function (m) { return m === 'v'; }).length; }, 0);
      $('#avg').textContent = (sum / rows.length).toFixed(1);
      var stu = studentsOf('7b');
      var totalClass = stu.length || rows.length;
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

    $('#register').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-r]'); if (!b) return;
      var r = rows[+b.dataset.r], q = +b.dataset.q; r[q] = r[q] === 'v' ? 'x' : 'v'; render(); // BACKEND: save teacher override.
    });
    $('#unnamed').addEventListener('click', function (e) {
      var b = e.target.closest('[data-confirm]'); if (!b) return;
      var u = unnamed.filter(function (x) { return x.id === b.dataset.confirm; })[0];
      var name = $('#' + u.id).value;
      if (name === '__new') { name = (prompt('Student name') || '').trim(); }
      if (!name || name === 'Choose student…') { $('#' + u.id).focus(); return; }
      unnamed = unnamed.filter(function (x) { return x !== u; });
      rows.push([name].concat(u.marks)); render();
    });
    $('#exportCsv').addEventListener('click', function () {
      var csv = 'Student,Q1,Q2,Q3,Q4,Q5,Total\n' + rows.map(function (r) {
        return '"' + r[0].replace(/"/g, '""') + '",' + r.slice(1).map(function (m) { return m === 'v' ? 1 : 0; }).join(',') + ',' + r.slice(1).filter(function (m) { return m === 'v'; }).length;
      }).join('\n');
      download('fractions_quiz_results.csv', csv);
    });
    render();
  }

  /* ---------------- Reports ---------------- */
  function initReports() {
    var topics = [['Multiplying fractions', 91], ['Simplifying', 86], ['Subtracting fractions', 58], ['Word problems', 49], ['Dividing fractions', 44], ['Adding unlike fractions', 36]];
    var cols = ['Add', 'Subtract', 'Multiply', 'Divide', 'Simplify', 'Word probs'];
    var rows = [['Diya Kulkarni', [95, 90, 100, 92, 100, 80]], ['Kabir Shah', [80, 75, 95, 70, 90, 72]], ['Naina Patel', [55, 60, 92, 50, 88, 45]], ['Meera Iyer', [35, 52, 90, 45, 85, 40]], ['Aarav Mehta', [30, 48, 88, 38, 80, 42]], ['Ishaan Rao', [28, 50, 85, 35, 90, 38]], ['Alex Miller', [20, 30, 82, 25, 78, 30]], ['Rohan Das', [25, 40, 86, 30, 75, 35]]];
    var band = function (v) { return v < 40 ? 'hm0' : v < 70 ? 'hm1' : v < 90 ? 'hm2' : 'hm3'; };

    $('#topics').innerHTML = topics.map(function (t) {
      return '<div class="stack gap-6"><div class="row between small"><span>' + esc(t[0]) + '</span><span style="font-weight:600">' + t[1] + '%</span></div>' +
        '<div class="bar" role="img" aria-label="' + esc(t[0]) + ': ' + t[1] + ' percent mastered"><span class="' + (t[1] < 50 ? 'low' : '') + '" style="width:' + t[1] + '%"></span></div></div>';
    }).join('');
    $('#heat').innerHTML = '<div class="heat-row head"><span></span>' + cols.map(function (c) { return '<span>' + c + '</span>'; }).join('') + '</div>' +
      rows.map(function (r) {
        return '<div class="heat-row"><span class="small">' + esc(r[0]) + '</span>' + r[1].map(function (v, i) {
          return '<span class="heat-cell ' + band(v) + '" title="' + esc(r[0]) + ' · ' + cols[i] + ': ' + v + '%">' + v + '</span>';
        }).join('') + '</div>';
      }).join('');

    $('#regen').addEventListener('click', function () {
      var btn = this; btn.disabled = true; btn.textContent = 'Writing…';
      $('#aiLoading').hidden = false; $('#aiBody').style.opacity = '.35';
      // BACKEND: POST topic/student mastery data to your LLM endpoint and render the reply.
      setTimeout(function () { btn.disabled = false; btn.textContent = 'Regenerate'; $('#aiLoading').hidden = true; $('#aiBody').style.opacity = '1'; }, 1400);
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
