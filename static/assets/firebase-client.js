/* InkGrade AI — Firebase Auth + Cloud Firestore Data Layer
 * All persistent user data (classes, students, assessments, graded submissions,
 * and user preferences) is stored in Cloud Firestore under /users/{uid}/...
 * No browser localStorage is used.
 */
(function () {
  'use strict';

  var SDK_VERSION = '10.14.1';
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

  async function signUpEmail(name, email, password) {
    await requireReady();
    try {
      var cred = await state.mods.auth.createUserWithEmailAndPassword(state.auth, email, password);
      if (name && cred.user) {
        await state.mods.auth.updateProfile(cred.user, { displayName: name });
      }
      await saveUserProfile(cred.user);
      return cred.user;
    } catch (err) {
      throw new Error(mapAuthError(err));
    }
  }

  async function signInGoogle() {
    await requireReady();
    try {
      var provider = new state.mods.auth.GoogleAuthProvider();
      var cred = await state.mods.auth.signInWithPopup(state.auth, provider);
      await saveUserProfile(cred.user);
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

  async function saveUserProfile(user) {
    if (!state.enabled || !state.db || !user) return;
    var fs = state.mods.fs;
    await fs.setDoc(
      userDocRef(user.uid),
      {
        uid: user.uid,
        email: user.email || '',
        displayName: user.displayName || '',
        updatedAt: fs.serverTimestamp()
      },
      { merge: true }
    );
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

  async function ensureStarterWorkspace(defaultClasses, defaultStudents) {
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
    (defaultClasses || []).forEach(function (cls, idx) {
      var clsRef = fs.doc(state.db, 'users', state.user.uid, 'classes', cls.id);
      batch.set(clsRef, Object.assign({}, cls, { createdAt: Date.now() - idx * 1000 }));
      var stuList = (defaultStudents && defaultStudents[cls.id]) || [];
      stuList.forEach(function (s, sIdx) {
        var docId = String(s.roll || ('row_' + sIdx)).replace(/[^a-zA-Z0-9_-]/g, '_');
        var stuRef = fs.doc(state.db, 'users', state.user.uid, 'classes', cls.id, 'students', docId);
        batch.set(stuRef, { roll: s.roll || '', name: s.name || '', email: s.email || '' });
      });
    });
    batch.set(userDocRef(state.user.uid), { seededStarter: true, currentClassId: (defaultClasses[0] && defaultClasses[0].id) || '7b' }, { merge: true });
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
      summary: submission.summary || '',
      image_url: submission.image_url || '',
      pages: submission.pages || [],
      annotations: submission.annotations || [],
      telemetry: submission.telemetry || null,
      createdAt: submission.createdAt || Date.now()
    }, { merge: true });
    return id;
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

  function initialsFor(user) {
    if (!user) return '?';
    var base = (user.displayName || user.email || 'U').trim();
    var parts = base.split(/[\s@._-]+/).filter(Boolean);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return base.slice(0, 2).toUpperCase();
  }

  function wireAvatarButtons() {
    init().then(function () {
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
    saveSubmission: saveSubmission,
    loadSubmissions: loadSubmissions,
    deleteSubmission: deleteSubmission
  };
})();
