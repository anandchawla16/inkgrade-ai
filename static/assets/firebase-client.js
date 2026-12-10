/* InkGrade AI — Firebase Auth + Cloud Firestore Data Layer
 * All persistent user data (classes, students, assessments, graded submissions,
 * and user preferences) is stored in Cloud Firestore under /users/{uid}/...
 * No browser localStorage is used.
 */
(function () {
  'use strict';

  var SDK_VERSION = '10.14.1';
  var SUPER_ADMIN_EMAILS = ['info@arcsolution.com', 'anandchawla16@gmail.com'];
  var PARENT_MONTHLY_LIMIT = 50;
  var state = {
    initialized: false,
    enabled: false,
    initPromise: null,
    app: null,
    auth: null,
    db: null,
    user: null,
    mods: null,
    listeners: []
  };

  function hasRequiredKeys(cfg) {
    return Boolean(cfg && cfg.apiKey && cfg.authDomain && cfg.projectId && cfg.appId);
  }

  async function resolveConfig() {
    var localCfg = window.INKGRADE_FIREBASE_CONFIG || {};
    if (hasRequiredKeys(localCfg)) return localCfg;

    try {
      var res = await fetch('/api/firebase-config');
      if (res.ok) {
        var payload = await res.json();
        if (payload && payload.configured && hasRequiredKeys(payload.config)) {
          return payload.config;
        }
      }
    } catch (_) { /* ignore */ }
    return null;
  }

  function notifyListeners(user) {
    state.listeners.forEach(function (cb) {
      try { cb(user); } catch (err) { console.warn('Auth listener error:', err); }
    });
  }

  async function init() {
    if (state.initPromise) return state.initPromise;

    state.initPromise = (async function () {
      var cfg = await resolveConfig();
      if (!cfg) {
        state.initialized = true;
        state.enabled = false;
        return { enabled: false, user: null };
      }

      try {
        var base = 'https://www.gstatic.com/firebasejs/' + SDK_VERSION;
        var appMod = await import(base + '/firebase-app.js');
        var authMod = await import(base + '/firebase-auth.js');
        var fsMod = await import(base + '/firebase-firestore.js');

        var app = appMod.getApps().length ? appMod.getApps()[0] : appMod.initializeApp(cfg);
        var auth = authMod.getAuth(app);
        var db = fsMod.getFirestore(app);

        state.app = app;
        state.auth = auth;
        state.db = db;
        state.mods = { app: appMod, auth: authMod, fs: fsMod };
        state.enabled = true;

        var firstUser = await new Promise(function (resolve) {
          var settled = false;
          authMod.onAuthStateChanged(auth, function (user) {
            state.user = user || null;
            notifyListeners(state.user);
            if (!settled) {
              settled = true;
              resolve(state.user);
            }
          });
        });

        state.initialized = true;
        return { enabled: true, user: firstUser };
      } catch (err) {
        console.error('Firebase SDK failed to initialize:', err);
        state.initialized = true;
        state.enabled = false;
        return { enabled: false, user: null };
      }
    })();

    return state.initPromise;
  }

  function mapAuthError(err) {
    var code = (err && err.code) || '';
    if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
      return 'Incorrect email or password.';
    }
    if (code === 'auth/email-already-in-use') {
      return 'An account with this email already exists.';
    }
    if (code === 'auth/weak-password') {
      return 'Password must be at least 6 characters.';
    }
    if (code === 'auth/popup-closed-by-user') {
      return 'Google sign-in popup was closed before completing.';
    }
    if (code === 'auth/operation-not-allowed' || code === 'auth/configuration-not-found') {
      return 'Enable Email/Password and Google sign-in in Firebase Console → Authentication → Sign-in method.';
    }
    return (err && err.message) || 'Authentication failed.';
  }

  async function requireReady() {
    await init();
    if (!state.enabled || !state.auth || !state.mods) {
      throw new Error('Firebase is not configured. Check static/assets/firebase-config.js.');
    }
  }

  async function requireAuth(redirectTo) {
    var info = await init();
    if (info.enabled && !info.user) {
      location.replace(redirectTo || 'login.html');
      return null;
    }
    return info.user;
  }

  function isSuperAdmin(user) {
    var u = user || state.user;
    var email = (u && u.email ? String(u.email) : '').trim().toLowerCase();
    return Boolean(email && SUPER_ADMIN_EMAILS.indexOf(email) !== -1);
  }

  async function signInEmail(email, password) {
    await requireReady();
    try {
      var cred = await state.mods.auth.signInWithEmailAndPassword(state.auth, email, password);
      await saveUserProfile(cred.user);
      return cred.user;
    } catch (err) {
      throw new Error(mapAuthError(err));
    }
  }

  async function signUpEmail(name, email, password, extra) {
    await requireReady();
    try {
      var cred = await state.mods.auth.createUserWithEmailAndPassword(state.auth, email, password);
      if (name && cred.user) {
        await state.mods.auth.updateProfile(cred.user, { displayName: name });
      }
      var profileExtra = Object.assign({ createdAt: new Date().toISOString() }, extra || {});
      await saveUserProfile(cred.user, profileExtra);
      return cred.user;
    } catch (err) {
      throw new Error(mapAuthError(err));
    }
  }

  async function signInGoogle(extra) {
    await requireReady();
    try {
      var provider = new state.mods.auth.GoogleAuthProvider();
      var cred = await state.mods.auth.signInWithPopup(state.auth, provider);
      await saveUserProfile(cred.user, extra || null);
      return cred.user;
    } catch (err) {
      throw new Error(mapAuthError(err));
    }
  }

  async function resetPassword(email) {
    await requireReady();
    try {
      await state.mods.auth.sendPasswordResetEmail(state.auth, email);
    } catch (err) {
      throw new Error(mapAuthError(err));
    }
  }

  async function signOut() {
    await init();
    try { sessionStorage.removeItem('inkgrade_session_gemini_key'); } catch (_) {}
    if (state.enabled && state.auth && state.mods) {
      await state.mods.auth.signOut(state.auth);
    }
    state.user = null;
  }

  async function getIdToken() {
    await init();
    if (!state.enabled || !state.user) return null;
    try {
      return await state.user.getIdToken();
    } catch (_) {
      return null;
    }
  }

  async function authFetch(url, options) {
    var opts = Object.assign({}, options || {});
    var headers = new Headers(opts.headers || {});
    var token = await getIdToken();
    if (token) {
      headers.set('Authorization', 'Bearer ' + token);
    }
    opts.headers = headers;
    return fetch(url, opts);
  }

  async function verifyBackendAuth() {
    try {
      var res = await authFetch('/api/auth/me');
      if (res.ok) return await res.json();
    } catch (_) {}
    return null;
  }

  /* ---------------- Firestore Helpers (/users/{uid}/...) ---------------- */
  function userDocRef(uid) {
    return state.mods.fs.doc(state.db, 'users', uid);
  }

  async function saveUserProfile(user, extra) {
    if (!state.enabled || !state.db || !user) return;
    var fs = state.mods.fs;
    var payload = {
      uid: user.uid,
      email: user.email || '',
      displayName: user.displayName || '',
      updatedAt: fs.serverTimestamp()
    };
    if (extra && typeof extra === 'object') {
      Object.keys(extra).forEach(function (k) {
        if (extra[k] !== undefined && extra[k] !== null && extra[k] !== '') {
          payload[k] = extra[k];
        }
      });
    }
    await fs.setDoc(userDocRef(user.uid), payload, { merge: true });
  }

  async function getPreferences() {
    await init();
    if (!state.enabled || !state.user) return {};
    var fs = state.mods.fs;
    var snap = await fs.getDoc(userDocRef(state.user.uid));
    return snap.exists() ? (snap.data() || {}) : {};
  }

  async function savePreferences(prefs) {
    await init();
    if (!state.enabled || !state.user) return false;
    var fs = state.mods.fs;
    await fs.setDoc(userDocRef(state.user.uid), Object.assign({}, prefs, { updatedAt: fs.serverTimestamp() }), { merge: true });
    return true;
  }

  async function ensureStarterWorkspace(defaultClasses, defaultStudents, defaultAssessments, defaultSubmissions) {
    await init();
    if (!state.enabled || !state.user) return false;
    var fs = state.mods.fs;
    var userSnap = await fs.getDoc(userDocRef(state.user.uid));
    if (userSnap.exists() && userSnap.data().seededStarter) {
      return false;
    }
    var existingClasses = await loadClasses();
    if (existingClasses && existingClasses.length > 0) {
      await savePreferences({ seededStarter: true });
      return false;
    }
    var batch = fs.writeBatch(state.db);
    var seedList = (defaultClasses && defaultClasses.length) ? [defaultClasses[0]] : [];
    seedList.forEach(function (cls, idx) {
      var clsRef = fs.doc(state.db, 'users', state.user.uid, 'classes', cls.id);
      batch.set(clsRef, Object.assign({}, cls, { createdAt: Date.now() - idx * 1000 }));
      var stuList = (defaultStudents && defaultStudents[cls.id]) || [];
      stuList.forEach(function (s, sIdx) {
        var docId = String(s.roll || ('row_' + sIdx)).replace(/[^a-zA-Z0-9_-]/g, '_');
        var stuRef = fs.doc(state.db, 'users', state.user.uid, 'classes', cls.id, 'students', docId);
        batch.set(stuRef, { roll: s.roll || '', name: s.name || '', email: s.email || '' });
      });
    });
    (defaultAssessments || []).forEach(function (asmt, idx) {
      var aId = asmt.id || ('demo_asm_' + idx);
      var aRef = fs.doc(state.db, 'users', state.user.uid, 'assessments', aId);
      batch.set(aRef, Object.assign({}, asmt, { id: aId, updatedAt: Date.now() - idx * 500 }));
    });
    (defaultSubmissions || []).forEach(function (sub, idx) {
      var sId = sub.id || ('demo_sub_' + idx);
      var sRef = fs.doc(state.db, 'users', state.user.uid, 'submissions', sId);
      batch.set(sRef, Object.assign({}, sub, { id: sId, createdAt: Date.now() - idx * 500 }));
    });
    batch.set(
      userDocRef(state.user.uid),
      {
        seededStarter: true,
        currentClassId: (seedList[0] && seedList[0].id) || 'demo-7b'
      },
      { merge: true }
    );
    await batch.commit();
    return true;
  }

  async function loadClasses() {
    await init();
    if (!state.enabled || !state.user) return null;
    var fs = state.mods.fs;
    var col = fs.collection(state.db, 'users', state.user.uid, 'classes');
    var q = fs.query(col, fs.orderBy('createdAt', 'desc'));
    var snap = await fs.getDocs(q);
    return snap.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
  }

  async function saveClass(cls) {
    await init();
    if (!state.enabled || !state.user || !cls || !cls.id) return false;
    var fs = state.mods.fs;
    var ref = fs.doc(state.db, 'users', state.user.uid, 'classes', cls.id);
    await fs.setDoc(ref, Object.assign({}, cls, { createdAt: cls.createdAt || Date.now() }), { merge: true });
    return true;
  }

  async function deleteClass(classId) {
    await init();
    if (!state.enabled || !state.user || !classId) return false;
    var fs = state.mods.fs;
    var col = fs.collection(state.db, 'users', state.user.uid, 'classes', classId, 'students');
    var snap = await fs.getDocs(col);
    var batch = fs.writeBatch(state.db);
    snap.docs.forEach(function (d) { batch.delete(d.ref); });
    batch.delete(fs.doc(state.db, 'users', state.user.uid, 'classes', classId));
    await batch.commit();
    return true;
  }

  async function loadStudents(classId) {
    await init();
    if (!state.enabled || !state.user || !classId) return null;
    var fs = state.mods.fs;
    var col = fs.collection(state.db, 'users', state.user.uid, 'classes', classId, 'students');
    var snap = await fs.getDocs(col);
    var items = snap.docs.map(function (d) { return d.data(); });
    items.sort(function (a, b) { return String(a.roll || '').localeCompare(String(b.roll || ''), undefined, { numeric: true }); });
    return items;
  }

  async function saveStudents(classId, list) {
    await init();
    if (!state.enabled || !state.user || !classId) return false;
    var fs = state.mods.fs;
    var col = fs.collection(state.db, 'users', state.user.uid, 'classes', classId, 'students');
    var existing = await fs.getDocs(col);
    var batch = fs.writeBatch(state.db);
    var nextKeys = {};
    (list || []).forEach(function (s, idx) {
      var docId = String(s.roll || ('row_' + idx)).replace(/[^a-zA-Z0-9_-]/g, '_');
      nextKeys[docId] = true;
      batch.set(fs.doc(col, docId), {
        roll: s.roll || '',
        name: s.name || '',
        email: s.email || ''
      });
    });
    existing.docs.forEach(function (d) {
      if (!nextKeys[d.id]) batch.delete(d.ref);
    });
    await batch.commit();
    return true;
  }

  async function loadAssessments() {
    await init();
    if (!state.enabled || !state.user) return null;
    var fs = state.mods.fs;
    var col = fs.collection(state.db, 'users', state.user.uid, 'assessments');
    var q = fs.query(col, fs.orderBy('updatedAt', 'desc'));
    var snap = await fs.getDocs(q);
    return snap.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
  }

  async function saveAssessment(assessment) {
    await init();
    if (!state.enabled || !state.user || !assessment) return false;
    var fs = state.mods.fs;
    var id = assessment.id || ('asm_' + Date.now().toString(36));
    var ref = fs.doc(state.db, 'users', state.user.uid, 'assessments', id);
    await fs.setDoc(ref, Object.assign({}, assessment, { id: id, updatedAt: Date.now() }), { merge: true });
    return id;
  }

  async function deleteAssessment(id) {
    await init();
    if (!state.enabled || !state.user || !id) return false;
    var fs = state.mods.fs;
    await fs.deleteDoc(fs.doc(state.db, 'users', state.user.uid, 'assessments', id));
    return true;
  }

  async function compressImageToDataUrl(file, maxWidth, quality) {
    if (!file) return '';
    if (/\.pdf$/i.test(file.name || '') || (file.type && file.type.indexOf('image/') !== 0)) return '';
    return new Promise(function (resolve) {
      try {
        var reader = new FileReader();
        reader.onload = function () {
          var img = new Image();
          img.onload = function () {
            try {
              var w = img.naturalWidth || img.width;
              var h = img.naturalHeight || img.height;
              var cap = maxWidth || 1000;
              if (w > cap) {
                h = Math.round((h * cap) / w);
                w = cap;
              }
              var canvas = document.createElement('canvas');
              canvas.width = w;
              canvas.height = h;
              var ctx = canvas.getContext('2d');
              ctx.drawImage(img, 0, 0, w, h);
              var out = canvas.toDataURL('image/jpeg', quality || 0.72);
              resolve(out.length < 450000 ? out : '');
            } catch (_) {
              resolve('');
            }
          };
          img.onerror = function () { resolve(''); };
          img.src = reader.result;
        };
        reader.onerror = function () { resolve(''); };
        reader.readAsDataURL(file);
      } catch (_) {
        resolve('');
      }
    });
  }

  async function saveSubmission(submission) {
    await init();
    if (!state.enabled || !state.user || !submission) return false;
    var fs = state.mods.fs;
    var id = submission.id || ('sub_' + Date.now().toString(36));
    var ref = fs.doc(state.db, 'users', state.user.uid, 'submissions', id);
    await fs.setDoc(ref, {
      id: id,
      title: submission.title || ((submission.student_name || 'Student') + ' — ' + (submission.subject || 'Worksheet')),
      student_name: submission.student_name || 'Student',
      subject: submission.subject || '',
      overall_score: submission.overall_score || '',
      marks_obtained: submission.marks_obtained != null ? submission.marks_obtained : null,
      total_marks: submission.total_marks != null ? submission.total_marks : null,
      attempted_total: submission.attempted_total != null ? submission.attempted_total : null,
      percentage: submission.percentage != null ? submission.percentage : null,
      attempted_percentage: submission.attempted_percentage != null ? submission.attempted_percentage : null,
      missing_questions: submission.missing_questions || [],
      question_scores: submission.question_scores || [],
      summary: submission.summary || '',
      voice_script: submission.voice_script || '',
      voice_script_hi: submission.voice_script_hi || '',
      voice_script_mr: submission.voice_script_mr || '',
      image_url: submission.image_url || '',
      preview_data_url: submission.preview_data_url || '',
      portal: submission.portal || 'teacher',
      childId: submission.childId || '',
      childName: submission.childName || '',
      childGrade: submission.childGrade || '',
      header_student_name: submission.header_student_name || '',
      detected_topics: submission.detected_topics || [],
      question_paper_filename: submission.question_paper_filename || '',
      pages: submission.pages || [],
      annotations: submission.annotations || [],
      telemetry: submission.telemetry || null,
      createdAt: submission.createdAt || Date.now()
    }, { merge: true });
    return id;
  }

  async function loadSubmissionById(id) {
    await init();
    if (!state.enabled || !state.user || !id) return null;
    var fs = state.mods.fs;
    var snap = await fs.getDoc(fs.doc(state.db, 'users', state.user.uid, 'submissions', id));
    return snap.exists() ? Object.assign({ id: snap.id }, snap.data()) : null;
  }

  async function loadSubmissions() {
    await init();
    if (!state.enabled || !state.user) return null;
    var fs = state.mods.fs;
    var col = fs.collection(state.db, 'users', state.user.uid, 'submissions');
    var q = fs.query(col, fs.orderBy('createdAt', 'desc'));
    var snap = await fs.getDocs(q);
    return snap.docs.map(function (d) { return d.data(); });
  }

  async function deleteSubmission(id) {
    await init();
    if (!state.enabled || !state.user || !id) return false;
    var fs = state.mods.fs;
    await fs.deleteDoc(fs.doc(state.db, 'users', state.user.uid, 'submissions', id));
    return true;
  }

  /* ---------------- Parent Portal: Children & Monthly Quota ---------------- */
  function currentMonthKey() {
    var d = new Date();
    var m = String(d.getUTCMonth() + 1).padStart(2, '0');
    return d.getUTCFullYear() + '-' + m;
  }

  async function loadChildren() {
    await init();
    if (!state.enabled || !state.user) return null;
    var fs = state.mods.fs;
    var col = fs.collection(state.db, 'users', state.user.uid, 'children');
    var q = fs.query(col, fs.orderBy('createdAt', 'asc'));
    var snap = await fs.getDocs(q);
    return snap.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
  }

  async function saveChild(child) {
    await init();
    if (!state.enabled || !state.user || !child || !child.name) return null;
    var fs = state.mods.fs;
    var id = child.id || ('child_' + Date.now().toString(36));
    var ref = fs.doc(state.db, 'users', state.user.uid, 'children', id);
    await fs.setDoc(ref, {
      id: id,
      name: String(child.name).trim(),
      grade: String(child.grade || '').trim(),
      createdAt: child.createdAt || Date.now()
    }, { merge: true });
    return id;
  }

  async function deleteChild(childId) {
    await init();
    if (!state.enabled || !state.user || !childId) return false;
    var fs = state.mods.fs;
    await fs.deleteDoc(fs.doc(state.db, 'users', state.user.uid, 'children', childId));
    return true;
  }

  async function getMonthlyUsage() {
    await init();
    var month = currentMonthKey();
    if (!state.enabled || !state.user) {
      return { month: month, sheetsCount: 0, limit: PARENT_MONTHLY_LIMIT, remaining: PARENT_MONTHLY_LIMIT };
    }
    var fs = state.mods.fs;
    var snap = await fs.getDoc(fs.doc(state.db, 'users', state.user.uid, 'usage', month));
    var count = snap.exists() ? Number((snap.data() || {}).sheetsCount || 0) : 0;
    return {
      month: month,
      sheetsCount: count,
      limit: PARENT_MONTHLY_LIMIT,
      remaining: Math.max(0, PARENT_MONTHLY_LIMIT - count)
    };
  }

  async function incrementMonthlyUsage() {
    await init();
    if (!state.enabled || !state.user) return null;
    var fs = state.mods.fs;
    var month = currentMonthKey();
    var ref = fs.doc(state.db, 'users', state.user.uid, 'usage', month);
    var snap = await fs.getDoc(ref);
    var curr = snap.exists() ? Number((snap.data() || {}).sheetsCount || 0) : 0;
    if (curr >= PARENT_MONTHLY_LIMIT) {
      throw new Error('Monthly limit of ' + PARENT_MONTHLY_LIMIT + ' sheets reached for this month.');
    }
    var next = curr + 1;
    await fs.setDoc(ref, {
      month: month,
      sheetsCount: next,
      limit: PARENT_MONTHLY_LIMIT,
      updatedAt: new Date().toISOString()
    }, { merge: true });
    return {
      month: month,
      sheetsCount: next,
      limit: PARENT_MONTHLY_LIMIT,
      remaining: Math.max(0, PARENT_MONTHLY_LIMIT - next)
    };
  }

  /* ---------------- School Rollout & Super Admin ---------------- */
  async function saveSchoolInquiry(record) {
    await init();
    if (!state.enabled || !state.db || !record) return null;
    var fs = state.mods.fs;
    var id = record.id || ('inq_' + Date.now().toString(36));
    await fs.setDoc(fs.doc(state.db, 'school_inquiries', id), Object.assign({ id: id }, record));
    return id;
  }

  async function logGenerationCost(entry) {
    await init();
    if (!state.enabled || !state.user || !entry) return null;
    var fs = state.mods.fs;
    var id = entry.id || ('cost_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6));
    var payload = {
      id: id,
      type: entry.type || 'red_pen',
      uid: state.user.uid,
      userEmail: state.user.email || '',
      portal: entry.portal || 'teacher',
      modelOrVoice: entry.modelOrVoice || '',
      promptTokens: Number(entry.promptTokens || 0),
      candidateTokens: Number(entry.candidateTokens || 0),
      totalTokens: Number(entry.totalTokens || 0),
      chars: Number(entry.chars || 0),
      costUsd: Number(entry.costUsd || 0),
      latencySec: Number(entry.latencySec || 0),
      cached: Boolean(entry.cached),
      createdAt: entry.createdAt || new Date().toISOString()
    };
    await fs.setDoc(fs.doc(state.db, 'users', state.user.uid, 'generation_logs', id), payload);
    return id;
  }

  function parseCostNumber(raw) {
    if (typeof raw === 'number') return raw;
    if (typeof raw === 'string') {
      var n = parseFloat(raw.replace(/[$,\s]/g, ''));
      return isNaN(n) ? 0 : n;
    }
    return 0;
  }

  async function loadAdminAnalytics() {
    await init();
    if (!state.enabled || !state.user || !isSuperAdmin(state.user)) {
      throw new Error('Super Admin access is restricted.');
    }
    var fs = state.mods.fs;
    var inquiries = [];
    try {
      var inqSnap = await fs.getDocs(fs.collection(state.db, 'school_inquiries'));
      inquiries = inqSnap.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
      inquiries.sort(function (a, b) { return String(b.createdAt || '').localeCompare(String(a.createdAt || '')); });
    } catch (_) {}

    var usersSnap = await fs.getDocs(fs.collection(state.db, 'users'));
    var users = [];
    var totalSubmissions = 0;
    var totalAssessments = 0;
    var costLogs = [];
    var seenLogKeys = {};

    for (var i = 0; i < usersSnap.docs.length; i++) {
      var d = usersSnap.docs[i];
      var data = d.data() || {};
      var uid = d.id;
      var subsCount = 0;
      var classesCount = 0;
      var assessmentsCount = 0;
      try {
        var subsSnap = await fs.getDocs(fs.collection(state.db, 'users', uid, 'submissions'));
        subsCount = subsSnap.size;
        var clsSnap = await fs.getDocs(fs.collection(state.db, 'users', uid, 'classes'));
        classesCount = clsSnap.size;
        var asmtSnap = await fs.getDocs(fs.collection(state.db, 'users', uid, 'assessments'));
        assessmentsCount = asmtSnap.size;

        var gSnap = await fs.getDocs(fs.collection(state.db, 'users', uid, 'generation_logs'));
        gSnap.docs.forEach(function (gd) {
          var g = gd.data() || {};
          costLogs.push(g);
          if (g.submissionId) seenLogKeys[g.submissionId] = true;
        });

        // Include historical Red-Pen grading telemetry saved directly inside submissions
        subsSnap.docs.forEach(function (sd) {
          var sub = sd.data() || {};
          if (sub.telemetry && !seenLogKeys[sub.id || sd.id] && sub.telemetry.model_used !== 'Awaiting API Key') {
            var cNum = parseCostNumber(sub.telemetry.cost_usd);
            costLogs.push({
              id: 'sub_' + (sub.id || sd.id),
              type: 'red_pen',
              uid: uid,
              userEmail: data.email || uid,
              portal: sub.portal || 'teacher',
              modelOrVoice: sub.telemetry.model_used || 'gemini-flash-latest',
              promptTokens: Number(sub.telemetry.prompt_tokens || 0),
              candidateTokens: Number(sub.telemetry.candidate_tokens || 0),
              totalTokens: Number(sub.telemetry.total_tokens || 0),
              chars: 0,
              costUsd: cNum,
              latencySec: Number(sub.telemetry.latency_sec || 0),
              cached: false,
              createdAt: sub.createdAt ? new Date(sub.createdAt).toISOString() : ''
            });
          }
        });
      } catch (_) {}
      totalSubmissions += subsCount;
      totalAssessments += assessmentsCount;
      users.push({
        uid: uid,
        email: data.email || '',
        name: data.displayName || '',
        role: data.role || 'teacher',
        schoolName: data.schoolName || '',
        createdAt: data.createdAt || '',
        submissionsCount: subsCount,
        classesCount: classesCount,
        assessmentsCount: assessmentsCount
      });
    }

    costLogs.sort(function (a, b) { return String(b.createdAt || '').localeCompare(String(a.createdAt || '')); });
    var costSummary = {
      red_pen_usd: 0, red_pen_calls: 0, red_pen_tokens: 0,
      voice_usd: 0, voice_calls: 0, voice_chars: 0, voice_cache_hits: 0,
      ask_usd: 0, ask_calls: 0, ask_tokens: 0,
      total_usd: 0
    };
    costLogs.forEach(function (row) {
      var c = parseCostNumber(row.costUsd);
      costSummary.total_usd += c;
      if (row.type === 'red_pen') {
        costSummary.red_pen_usd += c;
        costSummary.red_pen_calls++;
        costSummary.red_pen_tokens += Number(row.totalTokens || 0);
      } else if (row.type === 'voice') {
        costSummary.voice_usd += c;
        costSummary.voice_calls++;
        costSummary.voice_chars += Number(row.chars || 0);
        if (row.cached) costSummary.voice_cache_hits++;
      } else if (row.type === 'ask_teacher') {
        costSummary.ask_usd += c;
        costSummary.ask_calls++;
        costSummary.ask_tokens += Number(row.totalTokens || 0);
      }
    });

    var activeGraders = users.filter(function (u) { return u.submissionsCount > 0; }).length;
    var parentsCount = users.filter(function (u) { return String(u.role).toLowerCase() === 'parent'; }).length;
    return {
      metrics: {
        total_users: users.length,
        teachers_count: users.length - parentsCount,
        parents_count: parentsCount,
        users_submitted_sheets: activeGraders,
        total_submissions: totalSubmissions,
        total_assessments: totalAssessments,
        total_inquiries: inquiries.length
      },
      users: users,
      inquiries: inquiries,
      generation_logs: costLogs.slice(0, 100),
      cost_summary: costSummary
    };
  }

  function initialsFor(user) {
    if (!user) return '?';
    var base = (user.displayName || user.email || 'U').trim();
    var parts = base.split(/[\s@._-]+/).filter(Boolean);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return base.slice(0, 2).toUpperCase();
  }

  function syncRoleNavLinks(user, role) {
    var appNav = document.querySelector('.app-header .nav');
    if (!appNav) return;
    var isParent = String(role || '').toLowerCase() === 'parent';

    var brandLogo = document.querySelector('.app-header .logo');
    if (brandLogo) {
      brandLogo.setAttribute('href', isParent ? 'parents.html' : 'classes.html');
    }

    var teacherHrefs = ['classes.html', 'students.html', 'assessment.html', 'results.html', 'reports.html'];
    if (isParent) {
      teacherHrefs.forEach(function (href) {
        var el = appNav.querySelector('a[href="' + href + '"]');
        if (el) el.remove();
      });
      if (!appNav.querySelector('a[href="parents.html"]')) {
        var pOnly = document.createElement('a');
        pOnly.href = 'parents.html';
        pOnly.textContent = 'Parents';
        if (location.pathname.endsWith('parents.html')) pOnly.setAttribute('aria-current', 'page');
        appNav.insertBefore(pOnly, appNav.firstChild);
      }
      if (!appNav.querySelector('a[href="demo.html"]')) {
        var dLink = document.createElement('a');
        dLink.href = 'demo.html';
        dLink.textContent = 'Live Demo';
        appNav.appendChild(dLink);
      }
    } else {
      if (user) {
        [
          ['classes.html', 'Classes'],
          ['assessment.html', 'Assessments'],
          ['reports.html', 'Reports']
        ].forEach(function (pair) {
          if (!appNav.querySelector('a[href="' + pair[0] + '"]')) {
            var tLink = document.createElement('a');
            tLink.href = pair[0];
            tLink.textContent = pair[1];
            if (location.pathname.endsWith(pair[0])) tLink.setAttribute('aria-current', 'page');
            appNav.insertBefore(tLink, appNav.querySelector('a[href="parents.html"]') || null);
          }
        });
      }
      if (!appNav.querySelector('a[href="parents.html"]')) {
        var pLink = document.createElement('a');
        pLink.href = 'parents.html';
        pLink.textContent = 'Parents';
        if (location.pathname.endsWith('parents.html')) pLink.setAttribute('aria-current', 'page');
        appNav.appendChild(pLink);
      }
    }

    var existingAdmin = appNav.querySelector('a[href="admin.html"]');
    if (isSuperAdmin(user)) {
      if (!existingAdmin) {
        var aLink = document.createElement('a');
        aLink.href = 'admin.html';
        aLink.textContent = 'Super Admin';
        if (location.pathname.endsWith('admin.html')) aLink.setAttribute('aria-current', 'page');
        appNav.appendChild(aLink);
      }
    } else if (existingAdmin) {
      existingAdmin.remove();
    }
  }

  function wireAvatarButtons() {
    init().then(async function () {
      var role = '';
      if (state.enabled && state.user) {
        try {
          var prefs = await getPreferences();
          role = (prefs && prefs.role) || '';
        } catch (_) {}
      }
      syncRoleNavLinks(state.user, role);
      var btns = document.querySelectorAll('.avatar');
      btns.forEach(function (btn) {
        if (state.enabled && state.user) {
          btn.textContent = initialsFor(state.user);
          btn.title = 'Signed in as ' + (state.user.email || state.user.displayName) + ' — Click to sign out';
          btn.onclick = function () {
            signOut().then(function () { location.href = 'login.html'; });
          };
        } else {
          btn.textContent = '?';
          btn.title = 'Sign in with Firebase';
          btn.onclick = function () { location.href = 'login.html'; };
        }
      });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', wireAvatarButtons);
  } else {
    wireAvatarButtons();
  }

  window.InkGradeFirebase = {
    init: init,
    isEnabled: function () { return state.enabled; },
    getUser: function () { return state.user; },
    isSuperAdmin: isSuperAdmin,
    requireAuth: requireAuth,
    onAuthChanged: function (cb) {
      state.listeners.push(cb);
      if (state.initialized) cb(state.user);
    },
    signInEmail: signInEmail,
    signUpEmail: signUpEmail,
    signInGoogle: signInGoogle,
    resetPassword: resetPassword,
    signOut: signOut,
    getIdToken: getIdToken,
    authFetch: authFetch,
    verifyBackendAuth: verifyBackendAuth,
    getPreferences: getPreferences,
    savePreferences: savePreferences,
    ensureStarterWorkspace: ensureStarterWorkspace,
    loadClasses: loadClasses,
    saveClass: saveClass,
    deleteClass: deleteClass,
    loadStudents: loadStudents,
    saveStudents: saveStudents,
    loadAssessments: loadAssessments,
    saveAssessment: saveAssessment,
    deleteAssessment: deleteAssessment,
    compressImageToDataUrl: compressImageToDataUrl,
    saveSubmission: saveSubmission,
    loadSubmissionById: loadSubmissionById,
    loadSubmissions: loadSubmissions,
    deleteSubmission: deleteSubmission,
    loadChildren: loadChildren,
    saveChild: saveChild,
    deleteChild: deleteChild,
    getMonthlyUsage: getMonthlyUsage,
    incrementMonthlyUsage: incrementMonthlyUsage,
    saveSchoolInquiry: saveSchoolInquiry,
    logGenerationCost: logGenerationCost,
    loadAdminAnalytics: loadAdminAnalytics
  };
})();
