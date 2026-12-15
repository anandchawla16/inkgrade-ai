// InkGrade AI — Client Application
let currentWorksheetData = null;
let currentSampleId = null;
let currentSpeechUtterance = null;
let currentAudioElement = null;
let currentSelectedLang = "en"; // "en", "hi", "mr"
let currentSelectedVoiceId = "en-male";
let currentFeedbackStyle = "script";
let speechRecognition = null;
let apiKey = "";
let selectedQuestionPaperFile = null;
let pendingUploadFile = null;
let markingsVisible = true;
let activeAnnotationIndex = 0;

// DOM Elements
const sampleListEl = document.getElementById("sample-list");
const sheetSelectEl = document.getElementById("sheet-select");
const binderDrawerEl = document.getElementById("binder-drawer");
const binderBackdropEl = document.getElementById("binder-backdrop");
const marginNotesTrackEl = document.getElementById("margin-notes-track");
const selectedFocusCardEl = document.getElementById("selected-focus-card");
const sheetTelemetryBarEl = document.getElementById("sheet-telemetry-bar");
const dropZoneEl = document.getElementById("drop-zone");
const fileInputEl = document.getElementById("file-input");
const stageLoadingEl = document.getElementById("stage-loading");
const emptyStateEl = document.getElementById("empty-state");
const sheetWrapperEl = document.getElementById("sheet-wrapper");
const sheetImageEl = document.getElementById("sheet-image");
const annotationOverlayEl = document.getElementById("annotation-overlay");
const scoreCardSectionEl = document.getElementById("score-card-section");
const cardStudentNameEl = document.getElementById("card-student-name");
const cardSubjectEl = document.getElementById("card-subject");
const cardScoreEl = document.getElementById("card-score");
const cardSummaryEl = document.getElementById("card-summary");
const activeSheetNameEl = document.getElementById("active-sheet-name");

// Voice Tutor Elements
const btnPlayVoiceEl = document.getElementById("btn-play-voice");
const btnStopVoiceEl = document.getElementById("btn-stop-voice");
const voiceBtnTextEl = document.getElementById("voice-btn-text");
const voiceBtnIconEl = document.getElementById("voice-btn-icon");
const voiceStatusEl = document.getElementById("voice-status");
const pulseIndicatorEl = document.getElementById("pulse-indicator");
const waveformBoxEl = document.getElementById("waveform-box");
const transcriptBodyEl = document.getElementById("transcript-body");
const voicePersonaSelectEl = document.getElementById("voice-persona-select");
const voiceTypeTagEl = document.getElementById("voice-type-tag");

// Talk-back Elements
const talkBackInputEl = document.getElementById("talk-back-input");
const btnMicEl = document.getElementById("btn-mic");
const btnSendQuestionEl = document.getElementById("btn-send-question");
const micStatusEl = document.getElementById("mic-status");

// API Key Modal Elements
const btnApiKeyEl = document.getElementById("btn-api-key");
const apiKeyLabelEl = document.getElementById("api-key-label");
const apiModalEl = document.getElementById("api-modal");
const btnCloseModalEl = document.getElementById("btn-close-modal");
const inputApiKeyEl = document.getElementById("input-api-key");
const btnSaveKeyEl = document.getElementById("btn-save-key");
const btnClearKeyEl = document.getElementById("btn-clear-key");

let serverHasApiKey = false;

// Initialize
document.addEventListener("DOMContentLoaded", async () => {
  try {
    apiKey = sessionStorage.getItem("inkgrade_session_gemini_key") || "";
  } catch (_) {}
  updateApiKeyDisplay();
  applyFeedbackStyle(currentFeedbackStyle);
  checkServerConfig();
  if (window.InkGradeFirebase) {
    try {
      await window.InkGradeFirebase.init();
    } catch (err) {
      console.warn("Firebase viewer init skipped:", err);
    }
  }
  await loadSampleSheets();
  setupEventListeners();
  initSpeechRecognition();
});

// Fixed Red Pen Script (Caveat Cursive) Default Styling
function applyFeedbackStyle() {
  currentFeedbackStyle = "script";
  if (annotationOverlayEl) {
    annotationOverlayEl.classList.add("theme-script");
  }
  if (sheetWrapperEl) {
    sheetWrapperEl.classList.add("theme-script");
  }
}

async function checkServerConfig() {
  try {
    const res = await fetch("/api/config");
    if (res.ok) {
      const data = await res.json();
      serverHasApiKey = !!data.has_server_key;
      updateApiKeyDisplay();
    }
  } catch (_) {}
}

function updateApiKeyDisplay() {
  if (!apiKeyLabelEl) return;
  if (apiKey) {
    apiKeyLabelEl.textContent = `API Key: ${apiKey.slice(0, 4)}...${apiKey.slice(-4)}`;
    apiKeyLabelEl.style.color = "#4ade80";
  } else if (serverHasApiKey) {
    apiKeyLabelEl.textContent = "API Key: Connected (Cloud/Env)";
    apiKeyLabelEl.style.color = "#4ade80";
  } else {
    apiKeyLabelEl.textContent = "API Key: Demo Mode";
    apiKeyLabelEl.style.color = "";
  }
}

// Assignment Binder State & Management
let assignmentsList = [];

// Load Pre-generated Sample Sheets (or Single-Sheet / Submission / Demo Mode)
async function loadSampleSheets() {
  const urlParams = new URLSearchParams(window.location.search);
  const singleMode = urlParams.get("single") === "1";
  const submissionId = urlParams.get("submission");
  const sampleParam = urlParams.get("sample");
  const demoSingle = urlParams.get("demo") === "1";
  const roleParam = urlParams.get("role");

  const backLink = document.getElementById("nav-back-link");
  if (backLink) {
    if (roleParam === "parent") {
      backLink.href = "parents.html";
      backLink.textContent = "← Parent Portal";
    } else if (submissionId) {
      backLink.href = "results.html";
      backLink.textContent = "← Results";
    } else if (demoSingle || singleMode) {
      backLink.href = "demo.html";
      backLink.textContent = "← Back to Demo";
    }
  }
  if ((submissionId || demoSingle) && activeSheetNameEl) {
    activeSheetNameEl.textContent = "Loading worksheet…";
  }

  function applySingleSheetChrome() {
    const switcher = document.querySelector(".sheet-switcher-wrap");
    const binderBtn = document.getElementById("btn-toggle-binder");
    const uploadBtn = document.getElementById("btn-header-upload");
    if (switcher) switcher.style.display = "none";
    if (binderBtn) binderBtn.style.display = "none";
    if (uploadBtn) uploadBtn.style.display = "none";
  }

  try {
    // 1. Transient uploaded sheet passed directly from demo.html
    if (demoSingle) {
      const raw = sessionStorage.getItem("inkgrade_demo_single");
      if (raw) {
        try {
          const singleData = JSON.parse(raw);
          applySingleSheetChrome();
          assignmentsList = [{
            id: "single-demo-upload",
            title: (singleData.student_name || "Marked Sheet") + " — " + (singleData.subject || "Worksheet"),
            subject: singleData.subject || "Uploaded Worksheet",
            description: singleData.overall_score || "Marked",
            isCustom: true,
            isSavedFirestore: true,
            savedData: singleData
          }];
          renderBinderList();
          selectAssignment(assignmentsList[0].id, assignmentsList[0].title);
          return;
        } catch (parseErr) {
          console.warn("Could not parse single demo sheet:", parseErr);
        }
      }
    }

    // 2. Specific Firestore submission requested (from Parents or Mark Book)
    if (submissionId && window.InkGradeFirebase) {
      try {
        await window.InkGradeFirebase.init();
        let sub = null;
        if (window.InkGradeFirebase.getUser()) {
          sub = await window.InkGradeFirebase.loadSubmissionById(submissionId);
        }
        if (sub) {
          applySingleSheetChrome();
          assignmentsList = [{
            id: sub.id,
            title: sub.title || ((sub.student_name || "Student") + " — " + (sub.subject || "Worksheet")),
            subject: sub.subject || "Saved Worksheet",
            description: sub.overall_score || "Marked",
            isCustom: true,
            isSavedFirestore: true,
            savedData: sub
          }];
          renderBinderList();
          selectAssignment(sub.id, assignmentsList[0].title);
          return;
        }
      } catch (subErr) {
        console.warn("Could not load requested submission:", subErr);
      }
    }

    const res = await fetch("/api/samples");
    const samples = await res.json();

    // 3. Single built-in sample requested from demo.html ("Mark a sample sheet")
    if (singleMode && sampleParam) {
      const sampleAlias = {
        fractions: "user_math_photo.jpg",
        decimals: "math_grade7_algebra.png",
        linear: "roll37_class9"
      };
      const resolvedId = sampleAlias[sampleParam] || sampleParam;
      const found = samples.find(s => s.id === resolvedId) || samples[0];
      if (found) {
        applySingleSheetChrome();
        assignmentsList = [{ ...found, isCustom: false }];
        renderBinderList();
        selectAssignment(found.id, found.title);
        return;
      }
    }

    let firebaseSubs = [];
    if (window.InkGradeFirebase && window.InkGradeFirebase.isEnabled() && window.InkGradeFirebase.getUser()) {
      try {
        const saved = await window.InkGradeFirebase.loadSubmissions();
        firebaseSubs = (saved || []).map(sub => ({
          id: sub.id,
          title: sub.title || `📄 ${sub.student_name || "Saved Sheet"}`,
          subject: sub.subject || "Saved in Firebase",
          description: `Saved score: ${sub.overall_score || "Marked"}`,
          isCustom: true,
          isSavedFirestore: true,
          savedData: sub
        }));
      } catch (fsErr) {
        console.warn("Could not load Firestore submissions:", fsErr);
      }
    }
    assignmentsList = [...firebaseSubs, ...samples.map(s => ({ ...s, isCustom: false }))];
    renderBinderList();

    // Auto-load requested sample (even without ?single=1) or first sample on start
    if (sampleParam) {
      const target = assignmentsList.find(a => a.id === sampleParam);
      if (target) {
        selectAssignment(target.id, target.title);
        return;
      }
    }
    if (assignmentsList.length > 0) {
      const first = assignmentsList[0];
      selectAssignment(first.id, first.title);
    } else {
      clearActiveWorksheet();
    }
  } catch (err) {
    console.error("Failed to load sample sheets", err);
  }
}

function openBinderDrawer() {
  if (binderDrawerEl) binderDrawerEl.classList.add("open");
  if (binderBackdropEl) binderBackdropEl.style.display = "block";
}

function closeBinderDrawer() {
  if (binderDrawerEl) binderDrawerEl.classList.remove("open");
  if (binderBackdropEl) binderBackdropEl.style.display = "none";
}

function updateBinderCount() {
  const badge = document.getElementById("binder-count-badge");
  if (!badge) return;
  const count = assignmentsList.length;
  badge.textContent = `(${count})`;
}

function renderSheetSwitcher() {
  if (!sheetSelectEl) return;
  sheetSelectEl.innerHTML = "";
  if (assignmentsList.length === 0) {
    const opt = document.createElement("option");
    opt.value = "";
    opt.textContent = "No assignments in binder";
    sheetSelectEl.appendChild(opt);
    return;
  }
  assignmentsList.forEach(a => {
    const opt = document.createElement("option");
    opt.value = a.id;
    opt.textContent = a.title;
    if (a.id === currentSampleId) opt.selected = true;
    sheetSelectEl.appendChild(opt);
  });
}

function renderBinderList() {
  updateBinderCount();
  renderSheetSwitcher();
  if (!sampleListEl) return;
  sampleListEl.innerHTML = "";

  if (assignmentsList.length === 0) {
    sampleListEl.innerHTML = `
      <div class="empty-binder-msg">
        <div>Binder is empty.</div>
        <div style="font-size: 11px; margin-top: 4px; color: #5F6478;">Drop a worksheet above or restore default samples:</div>
        <button type="button" class="nav-btn nav-btn-sm" style="margin-top: 10px;" id="btn-restore-empty">
          ↺ Restore Sample Sheets
        </button>
      </div>
    `;
    const btnRestoreEmpty = document.getElementById("btn-restore-empty");
    if (btnRestoreEmpty) {
      btnRestoreEmpty.addEventListener("click", restoreDefaultSamples);
    }
    return;
  }

  assignmentsList.forEach(assignment => {
    const card = document.createElement("div");
    card.className = "sample-card";
    if (currentSampleId === assignment.id) {
      card.classList.add("active");
    }
    card.dataset.id = assignment.id;
    card.innerHTML = `
      <button class="btn-card-delete" title="Delete assignment from binder" aria-label="Delete assignment" data-id="${assignment.id}">
        🗑️
      </button>
      <div class="sample-card-title">${escapeHtml(assignment.title)}</div>
      <div class="sample-card-subject">${escapeHtml(assignment.subject)}</div>
      <div class="sample-card-desc">${escapeHtml(assignment.description || '')}</div>
    `;

    // Click card to select & grade
    card.addEventListener("click", () => {
      selectAssignment(assignment.id, assignment.title);
      closeBinderDrawer();
    });

    // Delete button click
    const btnDelete = card.querySelector(".btn-card-delete");
    if (btnDelete) {
      btnDelete.addEventListener("click", (e) => {
        e.stopPropagation();
        deleteAssignment(assignment.id);
      });
    }

    sampleListEl.appendChild(card);
  });
}

function selectAssignment(id, title) {
  currentSampleId = id;
  if (sheetSelectEl && sheetSelectEl.value !== id) {
    sheetSelectEl.value = id;
  }
  document.querySelectorAll(".sample-card").forEach(c => {
    c.classList.toggle("active", c.dataset.id === id);
  });
  const assignment = assignmentsList.find(a => a.id === id);
  if (assignment) {
    if (assignment.isSavedFirestore && assignment.savedData) {
      activeSheetNameEl.textContent = assignment.title;
      renderGradedWorksheet(assignment.savedData);
    } else if (assignment.isCustom && assignment.files && assignment.files.length) {
      gradeUploadedFiles(assignment.files, false);
    } else if (assignment.isCustom && assignment.file) {
      gradeUploadedFile(assignment.file, false);
    } else {
      gradeSampleSheet(assignment.id, assignment.title);
    }
  }
}

function deleteAssignment(id) {
  const target = assignmentsList.find(a => a.id === id);
  const card = document.querySelector(`.sample-card[data-id="${id}"]`);
  if (card) {
    card.classList.add("deleting");
  }

  if (target && target.isSavedFirestore && window.InkGradeFirebase) {
    window.InkGradeFirebase.deleteSubmission(id).catch(err => console.warn("Firestore deleteSubmission failed:", err));
  }

  setTimeout(() => {
    // If the deleted assignment was currently open, clear the stage
    if (currentSampleId === id) {
      clearActiveWorksheet();
    }

    assignmentsList = assignmentsList.filter(a => a.id !== id);
    renderBinderList();
  }, 220);
}

function clearActiveWorksheet() {
  currentWorksheetData = null;
  currentSampleId = null;
  stopVoice();

  const cWrap = document.getElementById("sheet-container-wrapper");
  if (cWrap) cWrap.style.display = "none";
  if (sheetWrapperEl) sheetWrapperEl.style.display = "none";
  if (scoreCardSectionEl) scoreCardSectionEl.style.display = "none";
  if (sheetTelemetryBarEl) sheetTelemetryBarEl.style.display = "none";
  if (selectedFocusCardEl) selectedFocusCardEl.style.display = "none";
  if (marginNotesTrackEl) marginNotesTrackEl.innerHTML = "";
  if (annotationOverlayEl) annotationOverlayEl.innerHTML = "";

  const ocrSectionEl = document.getElementById("ocr-section");
  if (ocrSectionEl) ocrSectionEl.style.display = "none";

  const telSec = document.getElementById("telemetry-section");
  if (telSec) telSec.style.display = "none";

  const stampContainer = document.getElementById("nav-stamp-container");
  if (stampContainer) stampContainer.style.display = "none";

  const btnDeleteActive = document.getElementById("btn-delete-active-sheet");
  if (btnDeleteActive) btnDeleteActive.style.display = "none";

  const btnReGrade = document.getElementById("btn-re-grade");
  if (btnReGrade) btnReGrade.style.display = "none";

  const tbTelemetryPill = document.getElementById("toolbar-telemetry-pill");
  if (tbTelemetryPill) tbTelemetryPill.style.display = "none";

  const qpStatusPill = document.getElementById("qp-status-pill");
  if (qpStatusPill) qpStatusPill.style.display = "none";

  document.querySelectorAll(".sample-card").forEach(c => c.classList.remove("active"));

  if (activeSheetNameEl) activeSheetNameEl.textContent = "No Worksheet Loaded";
  if (emptyStateEl) emptyStateEl.style.display = "flex";

  if (transcriptBodyEl) {
    transcriptBodyEl.innerHTML = `<div class="transcript-placeholder">Assignment removed. Select or upload a worksheet from the left panel to begin audio feedback.</div>`;
  }
}

async function restoreDefaultSamples() {
  try {
    const res = await fetch("/api/samples");
    const samples = await res.json();
    const sampleIds = new Set(samples.map(s => s.id));
    const customUploads = assignmentsList.filter(a => a.isCustom && !sampleIds.has(a.id));
    assignmentsList = [...samples.map(s => ({ ...s, isCustom: false })), ...customUploads];
    renderBinderList();

    if (assignmentsList.length > 0) {
      const first = assignmentsList[0];
      selectAssignment(first.id, first.title);
    }
  } catch (e) {
    console.error("Failed to restore default samples", e);
  }
}

// Live Progress and Stepper Engine
let progressTimer = null;
let progressStartTime = 0;
let lastRetryFn = null;

const progressBarFillEl = document.getElementById("progress-bar-fill");
const progressPctEl = document.getElementById("progress-pct");
const loadingElapsedEl = document.getElementById("loading-elapsed");
const errorBannerEl = document.getElementById("error-banner");
const errorTitleEl = document.getElementById("error-title");
const errorMessageEl = document.getElementById("error-message");
const btnErrorRetryEl = document.getElementById("btn-error-retry");
const btnErrorOfflineEl = document.getElementById("btn-error-offline");
const btnErrorDismissEl = document.getElementById("btn-error-dismiss");

const step1El = document.getElementById("step-1");
const step2El = document.getElementById("step-2");
const step3El = document.getElementById("step-3");
const step4El = document.getElementById("step-4");

function setStep(stepNum, statusText, isDone) {
  const steps = [step1El, step2El, step3El, step4El];
  steps.forEach((el, idx) => {
    if (!el) return;
    if (idx + 1 < stepNum) {
      el.className = "step-item step-done";
      el.querySelector(".step-status").textContent = "Done ✓";
    } else if (idx + 1 === stepNum) {
      el.className = isDone ? "step-item step-done" : "step-item step-active";
      el.querySelector(".step-status").textContent = statusText;
    } else {
      el.className = "step-item";
      el.querySelector(".step-status").textContent = "Pending";
    }
  });
}

function showLoading(show) {
  if (progressTimer) {
    clearInterval(progressTimer);
    progressTimer = null;
  }

  if (show) {
    if (errorBannerEl) errorBannerEl.style.display = "none";
    emptyStateEl.style.display = "none";
    sheetWrapperEl.style.display = "none";
    const cWrap = document.getElementById("sheet-container-wrapper");
    if (cWrap) cWrap.style.display = "none";
    stageLoadingEl.style.display = "block";

    progressStartTime = Date.now();
    let currentPct = 15;
    if (progressBarFillEl) progressBarFillEl.style.width = "15%";
    if (progressPctEl) progressPctEl.textContent = "15%";
    if (loadingElapsedEl) loadingElapsedEl.textContent = "⏱️ Elapsed: 0.0s";
    setStep(1, "Complete ✓", true);

    progressTimer = setInterval(() => {
      const elapsed = ((Date.now() - progressStartTime) / 1000).toFixed(1);
      if (loadingElapsedEl) loadingElapsedEl.textContent = `⏱️ Elapsed: ${elapsed}s`;

      if (elapsed < 1.5) {
        currentPct = Math.min(35, currentPct + 2);
        setStep(2, "Processing...", false);
      } else if (elapsed < 4.5) {
        currentPct = Math.min(65, currentPct + 1.5);
        setStep(3, "Verifying Math/Logic...", false);
      } else if (elapsed < 9.0) {
        currentPct = Math.min(88, currentPct + 1);
        setStep(4, "Generating Annotations...", false);
      } else {
        // Slow network or large image - gently increment up to 94%
        currentPct = Math.min(94, currentPct + 0.3);
      }

      if (progressBarFillEl) progressBarFillEl.style.width = `${Math.round(currentPct)}%`;
      if (progressPctEl) progressPctEl.textContent = `${Math.round(currentPct)}%`;
    }, 120);

  } else {
    if (progressBarFillEl) progressBarFillEl.style.width = "100%";
    if (progressPctEl) progressPctEl.textContent = "100%";
    setStep(4, "Complete ✓", true);

    setTimeout(() => {
      stageLoadingEl.style.display = "none";
    }, 250);
  }
}

function showError(errMessage, retryFn, fallbackFn) {
  showLoading(false);
  lastRetryFn = retryFn;

  if (errorBannerEl) {
    errorBannerEl.style.display = "flex";
    if (errorMessageEl) errorMessageEl.textContent = errMessage || "An unexpected error occurred while analyzing the worksheet.";
    if (btnErrorOfflineEl) {
      if (fallbackFn) {
        btnErrorOfflineEl.style.display = "inline-flex";
        btnErrorOfflineEl.onclick = () => {
          errorBannerEl.style.display = "none";
          fallbackFn();
        };
      } else {
        btnErrorOfflineEl.style.display = "none";
      }
    }
  } else {
    alert("Grading Error: " + errMessage);
  }
}

if (btnErrorDismissEl) {
  btnErrorDismissEl.addEventListener("click", () => {
    if (errorBannerEl) errorBannerEl.style.display = "none";
  });
}

if (btnErrorRetryEl) {
  btnErrorRetryEl.addEventListener("click", () => {
    if (errorBannerEl) errorBannerEl.style.display = "none";
    if (lastRetryFn) lastRetryFn();
  });
}

// Grade Sample Sheet
async function gradeSampleSheet(sampleId, title) {
  currentSampleId = sampleId;
  showLoading(true);
  stopVoice();
  activeSheetNameEl.textContent = title;

  const formData = new FormData();
  formData.append("sample_id", sampleId);
  if (apiKey) formData.append("api_key", apiKey);

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 25000);

  const doFetch = window.InkGradeFirebase ? window.InkGradeFirebase.authFetch : fetch;
  try {
    const res = await doFetch("/api/grade", {
      method: "POST",
      body: formData,
      signal: controller.signal
    });
    clearTimeout(timeoutId);
    if (!res.ok) {
      const errJson = await res.json().catch(() => ({ detail: res.statusText }));
      throw new Error(errJson.detail || "Server error");
    }
    const data = await res.json();
    renderGradedWorksheet(data);
  } catch (err) {
    clearTimeout(timeoutId);
    const msg = err.name === "AbortError" 
      ? "Grading request timed out after 25s. Click Retry to re-evaluate." 
      : err.message;
    showError(
      msg,
      () => gradeSampleSheet(sampleId, title),
      () => {
        // Fallback to offline calibrated sample directly
        const sampleCard = document.querySelector(`.sample-card[data-id="${sampleId}"]`);
        if (sampleCard) sampleCard.click();
      }
    );
  } finally {
    showLoading(false);
  }
}

let activePageIndex = 0;
let chatHistory = [];

function escapeHtml(str) {
  if (!str) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

// Grade Uploaded Custom Exam File(s) - Supports Single or Multi-Page Exams
async function gradeUploadedFiles(fileList, addToList = true) {
  if (!fileList || !fileList.length) return;
  closeBinderDrawer();
  const files = Array.from(fileList);
  const isMulti = files.length > 1;

  if (addToList) {
    const uploadId = "upload_" + Date.now();
    currentSampleId = uploadId;
    const title = isMulti ? `📄 Exam (${files.length} Pages)` : `📄 ${files[0].name}`;
    const newAssignment = {
      id: uploadId,
      title: title,
      subject: "Exam Upload",
      description: `${files.length} page(s) uploaded at ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
      isCustom: true,
      files: files
    };
    assignmentsList.unshift(newAssignment);
    renderBinderList();
  }

  showLoading(true);
  stopVoice();
  activeSheetNameEl.textContent = isMulti ? `Exam: ${files.length} Pages` : `Uploaded: ${files[0].name}`;
  document.querySelectorAll(".sample-card").forEach(c => {
    c.classList.toggle("active", c.dataset.id === currentSampleId);
  });

  const formData = new FormData();
  files.forEach(f => formData.append("files", f));
  // Also pass primary file for backward compatibility
  formData.append("file", files[0]);
  if (selectedQuestionPaperFile) {
    formData.append("question_paper", selectedQuestionPaperFile);
  }
  if (apiKey) formData.append("api_key", apiKey);

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 150000);

  const doFetch = window.InkGradeFirebase ? window.InkGradeFirebase.authFetch : fetch;
  try {
    const res = await doFetch("/api/grade", {
      method: "POST",
      body: formData,
      signal: controller.signal
    });
    clearTimeout(timeoutId);
    if (!res.ok) {
      const errJson = await res.json().catch(() => ({ detail: res.statusText }));
      throw new Error(errJson.detail || "Server error");
    }
    const data = await res.json();
    if (window.InkGradeFirebase && window.InkGradeFirebase.isEnabled() && window.InkGradeFirebase.getUser()) {
      data.id = currentSampleId || data.id;
      window.InkGradeFirebase.saveSubmission(data).then(() => {
        const entry = assignmentsList.find(a => a.id === data.id);
        if (entry) {
          entry.isSavedFirestore = true;
          entry.savedData = data;
        }
      }).catch(err => console.warn("Firestore saveSubmission failed:", err));
    }
    renderGradedWorksheet(data);
  } catch (err) {
    clearTimeout(timeoutId);
    const msg = err.name === "AbortError" 
      ? "Grading request timed out. Google AI servers took longer than expected. Click Retry." 
      : err.message;
    showError(
      msg,
      () => gradeUploadedFiles(fileList, false),
      null // No fake fallback to user_math_photo.jpg for custom uploads!
    );
  } finally {
    showLoading(false);
  }
}

// Backward-compatible single-file alias
async function gradeUploadedFile(file, addToList = true) {
  return gradeUploadedFiles([file], addToList);
}

// Multi-Page Navigation Tab Bar
function renderPageTabs(pages) {
  const pageTabsBarEl = document.getElementById("page-tabs-bar");
  const pageTabsListEl = document.getElementById("page-tabs-list");
  if (!pageTabsBarEl || !pageTabsListEl) return;

  if (!pages || pages.length <= 1) {
    pageTabsBarEl.style.display = "none";
    return;
  }

  pageTabsBarEl.style.display = "flex";
  pageTabsListEl.innerHTML = "";

  pages.forEach((page, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `page-tab-btn ${idx === activePageIndex ? "active" : ""}`;
    btn.innerHTML = `📄 Page ${page.page_number || (idx + 1)}`;
    btn.addEventListener("click", () => {
      switchPage(idx);
    });
    pageTabsListEl.appendChild(btn);
  });
}

function setSheetImageWithFallback(primaryUrl, fallbackUrl) {
  if (!sheetImageEl) return;
  sheetImageEl.onerror = null;
  if (fallbackUrl && fallbackUrl !== primaryUrl) {
    sheetImageEl.onerror = () => {
      sheetImageEl.onerror = null;
      sheetImageEl.src = fallbackUrl;
    };
  }
  sheetImageEl.src = primaryUrl || fallbackUrl || "";
}

function switchPage(pageIndex) {
  if (!currentWorksheetData || !currentWorksheetData.pages) return;
  const pages = currentWorksheetData.pages;
  if (!pages[pageIndex]) return;

  activePageIndex = pageIndex;
  const page = pages[pageIndex];

  document.querySelectorAll(".page-tab-btn").forEach((btn, idx) => {
    btn.classList.toggle("active", idx === pageIndex);
  });

  setSheetImageWithFallback(page.image_url, page.preview_data_url || currentWorksheetData.preview_data_url);
  const pageAnns = page.annotations || [];
  renderQuestionCards(pageAnns);
  const triggerPageDraw = () => {
    requestAnimationFrame(() => {
      drawAnnotations(pageAnns);
      if (pageAnns.length > 0) {
        const firstErr = pageAnns.findIndex(a => a.status !== "correct");
        highlightAnnotation(firstErr >= 0 ? firstErr : 0);
      }
    });
  };
  sheetImageEl.onload = triggerPageDraw;
  if (sheetImageEl.complete && sheetImageEl.naturalHeight !== 0) {
    triggerPageDraw();
  }
}

function formatViewerMark(val) {
  const n = Math.round((Number(val) || 0) * 100) / 100;
  return Number.isInteger(n) ? String(n) : String(n).replace(/(\.\d*?[1-9])0+$/, "$1");
}

let showMissingViewerChips = false;

function renderFinalTotalBanner(data) {
  const banner = document.getElementById("final-total-banner");
  const scoreEl = document.getElementById("ftb-score");
  const chipsEl = document.getElementById("ftb-chips");
  if (!banner || !scoreEl || !chipsEl) return;

  const qScores = Array.isArray(data && data.question_scores) ? data.question_scores : [];
  if (!qScores.length && !(data && data.overall_score)) {
    banner.style.display = "none";
    return;
  }
  banner.style.display = "block";
  scoreEl.textContent = (data && data.overall_score) ? data.overall_score : "—";

  if (qScores.length) {
    const visibleQScores = showMissingViewerChips ? qScores : qScores.filter(q => q.present !== false);
    const chipSource = visibleQScores.length ? visibleQScores : qScores;
    chipsEl.innerHTML = chipSource.map(q => {
      const got = Number(q.marks_awarded || 0);
      const max = Number(q.max_marks || 0);
      const isMissing = q.present === false;
      if (isMissing) {
        const tip = escapeHtml((q.topic ? q.topic + ' — ' : '') + 'Section not found in scanned pages');
        return `<span class="ftb-chip" style="opacity:0.55;border-style:dashed" title="${tip}">Q${q.question_number}: —/${formatViewerMark(max)}</span>`;
      }
      const isLow = max > 0 && (got / max) < 0.5;
      const tip = q.topic ? ` title="${escapeHtml(q.topic)}"` : "";
      return `<span class="ftb-chip${isLow ? " low" : ""}"${tip}>Q${q.question_number}: ${formatViewerMark(got)}/${formatViewerMark(max)}</span>`;
    }).join("");
    const missingQs = qScores.filter(q => q.present === false).map(q => `Q${q.question_number}`);
    let noteEl = document.getElementById("ftb-missing-note");
    if (missingQs.length) {
      if (!noteEl) {
        noteEl = document.createElement("div");
        noteEl.id = "ftb-missing-note";
        noteEl.style.cssText = "margin-top:6px;font-size:11px;color:#64748b;";
        banner.appendChild(noteEl);
      }
      noteEl.innerHTML = `Omitted from PDF (${missingQs.length} unscanned, excluded from total): ${escapeHtml(missingQs.join(", "))} <button type="button" id="ftb-toggle-missing" style="border:0;background:none;color:#1d4ed8;text-decoration:underline;font:inherit;cursor:pointer;padding:0 4px">${showMissingViewerChips ? "Hide" : "Show"}</button>`;
      const btn = document.getElementById("ftb-toggle-missing");
      if (btn) {
        btn.onclick = () => {
          showMissingViewerChips = !showMissingViewerChips;
          renderFinalTotalBanner(data);
        };
      }
    } else if (noteEl) {
      noteEl.textContent = "";
    }
  } else {
    chipsEl.innerHTML = "";
    const noteEl = document.getElementById("ftb-missing-note");
    if (noteEl) noteEl.textContent = "";
  }
}

// Question Breakdown Panel (SmartLearners simplicity)
function renderQuestionCards(annotations) {
  const listEl = document.getElementById("question-cards-list");
  if (!listEl) return;
  listEl.innerHTML = "";

  if (!annotations || !annotations.length) {
    listEl.innerHTML = `<p class="empty-cards-placeholder">No questions detected on this sheet.</p>`;
    return;
  }

  annotations.forEach((ann, idx) => {
    const isCorrect = ann.status === "correct";
    const mMax = (ann.max_marks != null && Number(ann.max_marks) > 0) ? Number(ann.max_marks) : 1;
    const mGot = ann.marks_awarded != null ? Number(ann.marks_awarded) : (isCorrect ? mMax : 0);
    const isPassing = mMax > 0 ? (mGot * 2 >= mMax) : isCorrect;
    const isPartial = mGot > 0 && mGot < mMax;

    const card = document.createElement("div");
    card.className = `question-card ${isPassing ? "correct-card" : "incorrect-card"}`;
    card.id = `q-card-${idx}`;

    const qNum = ann.question_number || (idx + 1);
    const marks = `${formatViewerMark(mGot)} / ${formatViewerMark(mMax)} Marks`;
    const statusText = (mGot >= mMax) ? "✓ Full Marks" : (isPartial ? "◑ Partial" : "Needs Revision");
    const pillClass = isPassing ? "correct-pill" : "revision-pill";

    card.innerHTML = `
      <div class="q-header">
        <span class="q-title">Question ${qNum}</span>
        <span class="q-marks-pill ${pillClass}">${marks} • ${statusText}</span>
      </div>
      <div class="q-snippet">${escapeHtml(ann.extracted_text || "")}</div>
      <div class="q-note"><strong>${isCorrect ? "Teacher Note:" : "Correction:"}</strong> ${escapeHtml(ann.teacher_note || "")}</div>
      <div class="q-actions-row">
        <button type="button" class="btn-listen-q" id="btn-listen-q-${idx}">
          🔊 Listen (Q${qNum})
        </button>
        <span style="font-size: 10px; color: #94a3b8;">Click card to highlight</span>
      </div>
    `;

    card.addEventListener("click", () => {
      highlightAnnotation(idx);
    });

    const btnListen = card.querySelector(`#btn-listen-q-${idx}`);
    btnListen.addEventListener("click", (e) => {
      e.stopPropagation();
      playQuestionAudio(ann, qNum, btnListen);
    });

    listEl.appendChild(card);
  });
}

// Dedicated Question-wise Audio Player (Only on Click!)
function playQuestionAudio(ann, qNum, triggerBtn = null) {
  let exp = ann.spoken_explanation;
  if (currentSelectedLang === "hi" && ann.spoken_explanation_hi) {
    exp = ann.spoken_explanation_hi;
  } else if (currentSelectedLang === "mr" && ann.spoken_explanation_mr) {
    exp = ann.spoken_explanation_mr;
  }

  document.querySelectorAll(".btn-listen-q").forEach(b => b.classList.remove("playing"));
  if (triggerBtn) triggerBtn.classList.add("playing");

  const title = `🔊 Explaining Question ${qNum}...`;
  const directAudioUrl = `/audio/q${ann.question_number}_${currentSelectedVoiceId}.mp3`;
  speakText(exp, currentSelectedLang, currentSelectedVoiceId, directAudioUrl, title);
}

// Paper-Aware Teacher Chatbot Initialization
function initTeacherChat(data) {
  chatHistory = [];
  const chatContainer = document.getElementById("chat-messages");
  if (!chatContainer) return;

  const teacherName = currentSelectedLang === "hi" ? "श्री वर्मा" : (currentSelectedLang === "mr" ? "सौ. कुलकर्णी" : "Mrs. Davis");
  const scoreText = data.overall_score || "1 / 3";

  chatContainer.innerHTML = `
    <div class="chat-msg teacher-msg">
      <div class="msg-avatar">🧑‍🏫</div>
      <div class="msg-bubble">
        <div class="msg-author">${teacherName} • AI Teacher</div>
        <div class="msg-text">Hello! I've graded your exam (Score: ${scoreText}). Click <strong>🔊 Listen</strong> on any problem in the Question Breakdown, or ask me below why any step was marked right or wrong!</div>
      </div>
    </div>
  `;

  if (talkBackInputEl) talkBackInputEl.disabled = false;
  if (btnMicEl) btnMicEl.disabled = false;
  if (btnSendQuestionEl) btnSendQuestionEl.disabled = false;
}

// Render Results on Screen & Canvas
function renderGradedWorksheet(data) {
  currentWorksheetData = data;
  emptyStateEl.style.display = "none";
  sheetWrapperEl.style.display = "inline-block";
  scoreCardSectionEl.style.display = "block";

  // Score Card
  cardStudentNameEl.textContent = data.student_name || "Student";
  cardSubjectEl.textContent = data.subject || "Worksheet";
  cardScoreEl.textContent = data.overall_score || "";
  cardSummaryEl.textContent = data.summary || "";

  // Question Paper Grounding Indicator
  const qpStatusPill = document.getElementById("qp-status-pill");
  if (qpStatusPill) {
    if (data.has_question_paper) {
      qpStatusPill.style.display = "inline-flex";
      qpStatusPill.textContent = `📑 QP Grounded${data.question_paper_filename ? `: ${data.question_paper_filename}` : ''}`;
    } else {
      qpStatusPill.style.display = "none";
    }
  }

  // Populate Handwriting OCR Extraction Console in UI
  const ocrSectionEl = document.getElementById("ocr-section");
  const ocrConsoleCardEl = document.getElementById("ocr-console-card");
  if (ocrSectionEl && ocrConsoleCardEl) {
    ocrSectionEl.style.display = "block";
    ocrConsoleCardEl.innerHTML = "";
    
    data.annotations.forEach(ann => {
      const itemEl = document.createElement("div");
      itemEl.className = "ocr-item";
      const isCorrect = ann.status === "correct";
      const studentAns = ann.student_answer || (isCorrect ? (ann.expected_answer || "Correct") : "N/A");
      itemEl.innerHTML = `
        <div class="ocr-q-header">
          <span class="ocr-q-badge">Question ${ann.question_number}</span>
          <span class="ocr-status-tag ${isCorrect ? 'correct' : 'incorrect'}">
            ${isCorrect ? `✓ Correct${studentAns && studentAns !== 'Correct' ? ` (${studentAns})` : ''}` : '✗ Incorrect'}
          </span>
        </div>
        <div class="ocr-raw-text">${ann.extracted_text || ann.error_step || 'Extracted step'}</div>
        <div class="ocr-answers">
          <span>Student Answer: <strong>${studentAns}</strong></span>
          ${ann.expected_answer ? `<span>Expected: <strong>${ann.expected_answer}</strong></span>` : ''}
        </div>
      `;
      ocrConsoleCardEl.appendChild(itemEl);
    });
  }

  // Print Structured Handwriting Extraction to Browser Console (F12)
  console.group("%c📝 [InkGrade AI] Handwriting Extraction & OCR Analysis", "background: #1e293b; color: #38bdf8; font-size: 14px; font-weight: bold; padding: 4px;");
  console.log("%cStudent Name:", "font-weight: bold;", data.student_name);
  console.log("%cSubject:", "font-weight: bold;", data.subject);
  console.log("%cOverall Score:", "font-weight: bold; color: #22c55e;", data.overall_score);
  console.log("%cTeacher Summary:", "color: #94a3b8;", data.summary);
  console.table(data.annotations.map(a => ({
    "Q#": a.question_number,
    "Status": a.status.toUpperCase(),
    "Extracted Handwriting": a.extracted_text || a.error_step || "N/A",
    "Student Answer": a.student_answer || (a.status === 'correct' ? (a.expected_answer || 'Correct') : 'N/A'),
    "Expected Answer": a.expected_answer || 'N/A',
    "Teacher Note": a.teacher_note
  })));
  console.groupEnd();

  // Populate AI Model, Cost & Token Telemetry in UI
  if (data.telemetry) {
    const telSec = document.getElementById("telemetry-section");
    if (telSec) telSec.style.display = "block";
    const telModelTag = document.getElementById("telemetry-model-tag");
    if (telModelTag) telModelTag.textContent = data.telemetry.model_used;
    const telModel = document.getElementById("tel-model");
    if (telModel) telModel.textContent = data.telemetry.model_used;
    const telTokens = document.getElementById("tel-tokens");
    if (telTokens) telTokens.textContent = (data.telemetry.total_tokens || 0).toLocaleString();
    const telPrompt = document.getElementById("tel-prompt-tokens");
    if (telPrompt) telPrompt.textContent = `${data.telemetry.prompt_tokens || 0} (Prompt + Image)`;
    const telCand = document.getElementById("tel-candidate-tokens");
    if (telCand) telCand.textContent = `${data.telemetry.candidate_tokens || 0} (JSON Boxes)`;
    const telCost = document.getElementById("tel-cost");
    if (telCost) telCost.textContent = `${data.telemetry.cost_usd || "$0.0002"} (~0.02¢)`;
    const telLat = document.getElementById("tel-latency");
    if (telLat) telLat.textContent = `${data.telemetry.latency_sec || 1.15}s`;

    console.group("%c⚡ [InkGrade AI] Cost, Model & Token Telemetry", "background: #1e1b4b; color: #a855f7; font-size: 14px; font-weight: bold; padding: 4px;");
    console.log("%cModel Used:", "font-weight: bold;", data.telemetry.model_used);
    console.log("%cPrompt Tokens (Image + Rules):", "font-weight: bold;", data.telemetry.prompt_tokens);
    console.log("%cOutput Tokens (JSON Annotations):", "font-weight: bold;", data.telemetry.candidate_tokens);
    console.log("%cTotal Tokens:", "font-weight: bold; color: #38bdf8;", data.telemetry.total_tokens);
    console.log("%cEstimated Cost (USD):", "font-weight: bold; color: #22c55e;", data.telemetry.cost_usd, `(${data.telemetry.cost_note})`);
    console.log("%cLatency:", "font-weight: bold; color: #f59e0b;", `${data.telemetry.latency_sec}s`);
    console.groupEnd();
  }

  // Show Sheet Container and Prominent Telemetry Bar Below Image
  const sheetContainerWrapperEl = document.getElementById("sheet-container-wrapper");
  if (sheetContainerWrapperEl) sheetContainerWrapperEl.style.display = "flex";
  if (sheetWrapperEl) sheetWrapperEl.style.display = "inline-block";

  // Populate Authentic Teacher Rubber Stamp in Header
  const stampContainer = document.getElementById("nav-stamp-container");
  const stampScore = document.getElementById("stamp-score");
  const stampVerdict = document.getElementById("stamp-verdict");
  const rubberStamp = document.getElementById("rubber-stamp");
  if (stampContainer && data.overall_score) {
    stampContainer.style.display = "block";
    if (stampScore) stampScore.textContent = data.overall_score;
    const hasIncorrect = (data.annotations || []).some(a => a.status === "incorrect");
    const scorePctMatch = String(data.overall_score || "").match(/\((\d+)%\)/);
    const pctNum = data.percentage != null ? Number(data.percentage) : (scorePctMatch ? Number(scorePctMatch[1]) : (hasIncorrect ? 70 : 100));
    if (stampVerdict) {
      if (!hasIncorrect && pctNum >= 95) {
        stampVerdict.textContent = "100% PERFECT";
        if (rubberStamp) rubberStamp.className = "rubber-stamp stamp-perfect";
      } else if (pctNum < 50) {
        stampVerdict.textContent = "NEEDS REVISION";
        if (rubberStamp) rubberStamp.className = "rubber-stamp stamp-revision";
      } else {
        stampVerdict.textContent = "PASSED";
        if (rubberStamp) rubberStamp.className = "rubber-stamp stamp-passed";
      }
    }
  }

  // Populate Subtle Telemetry Footer Bar
  if (data.telemetry) {
    if (sheetTelemetryBarEl) sheetTelemetryBarEl.style.display = "flex";
    const barModel = document.getElementById("bar-model");
    if (barModel) barModel.textContent = data.telemetry.model_used;
    const barTokens = document.getElementById("bar-tokens");
    if (barTokens) barTokens.textContent = (data.telemetry.total_tokens || 0).toLocaleString();
    const barTokensDetail = document.getElementById("bar-tokens-detail");
    if (barTokensDetail) barTokensDetail.textContent = `(${data.telemetry.prompt_tokens || 0} in / ${data.telemetry.candidate_tokens || 0} out)`;
    const barCost = document.getElementById("bar-cost");
    if (barCost) barCost.textContent = `${data.telemetry.cost_usd || "$0.000237"}`;
    const barLatency = document.getElementById("bar-latency");
    if (barLatency) barLatency.textContent = `${data.telemetry.latency_sec || 1.15}s`;
  } else if (sheetTelemetryBarEl) {
    sheetTelemetryBarEl.style.display = "none";
  }

  // Enable Voice & Inputs
  if (btnPlayVoiceEl) btnPlayVoiceEl.disabled = false;
  if (talkBackInputEl) talkBackInputEl.disabled = false;
  if (btnMicEl) btnMicEl.disabled = false;
  if (btnSendQuestionEl) btnSendQuestionEl.disabled = false;

  // Show Delete Active Sheet Button in Stage Toolbar
  const btnDeleteActive = document.getElementById("btn-delete-active-sheet");
  if (btnDeleteActive) btnDeleteActive.style.display = "inline-flex";

  // Setup Multi-Page Exam Pages
  activePageIndex = 0;
  const pages = (data.pages && data.pages.length) ? data.pages : [
    {
      page_number: 1,
      title: "Page 1",
      image_url: data.image_url,
      annotations: data.annotations || []
    }
  ];
  data.pages = pages;
  renderPageTabs(pages);

  // Populate Question-wise Breakdown & Final Total Banner
  renderFinalTotalBanner(data);
  renderQuestionCards(data.annotations || []);

  // Initialize Paper-Aware Teacher Chatbot
  initTeacherChat(data);

  // Load Image and Overlay Markings for active page
  const pageAnns = pages[0].annotations || [];
  setSheetImageWithFallback(pages[0].image_url, pages[0].preview_data_url || data.preview_data_url);
  const triggerDraw = () => {
    requestAnimationFrame(() => {
      drawAnnotations(pageAnns);
      if (pageAnns.length > 0) {
        const firstErr = pageAnns.findIndex(a => a.status !== "correct");
        highlightAnnotation(firstErr >= 0 ? firstErr : 0);
      } else if (selectedFocusCardEl) {
        selectedFocusCardEl.style.display = "none";
      }
    });
  };

  sheetImageEl.onload = triggerDraw;
  if (sheetImageEl.complete && sheetImageEl.naturalHeight !== 0) {
    triggerDraw();
  }

  // NOTE: Voice output is strictly ON-CLICK ONLY (Question-wise). Auto-play is completely disabled.
}

// Option 2: Clean Paper Outlines + Synchronized Collision-Free Red-Pen Margin Gutter
function getActiveAnnotations() {
  if (!currentWorksheetData) return [];
  if (currentWorksheetData.pages && currentWorksheetData.pages[activePageIndex]) {
    return currentWorksheetData.pages[activePageIndex].annotations || [];
  }
  return currentWorksheetData.annotations || [];
}

function drawAnnotations(annotations) {
  annotationOverlayEl.innerHTML = "";
  if (marginNotesTrackEl) {
    marginNotesTrackEl.innerHTML = "";
    marginNotesTrackEl.style.minHeight = "";
  }
  if (!annotations || !annotations.length) return;

  annotationOverlayEl.classList.toggle("hidden-markings", !markingsVisible);

  // Measure rendered paper height for vertical alignment in margin gutter
  const imgHeight = sheetImageEl ? (sheetImageEl.clientHeight || 680) : 680;
  const marginItems = [];

  annotations.forEach((ann, idx) => {
    const [ymin, xmin, ymax, xmax] = ann.box_2d || [100, 100, 200, 400];
    const topPct = (ymin / 10).toFixed(2);
    const leftPct = (xmin / 10).toFixed(2);
    const widthPct = Math.max(4, (xmax - xmin) / 10).toFixed(2);
    const heightPct = Math.max(3, (ymax - ymin) / 10).toFixed(2);
    const isCorrect = ann.status === "correct";
    const qNum = ann.question_number || (idx + 1);

    // 1. Clean Non-Occluding Dashed Outline + Small Corner Tick on Paper
    const boxEl = document.createElement("div");
    boxEl.className = isCorrect ? "correct-box" : "correction-box";
    boxEl.id = `box-ann-${idx}`;
    boxEl.style.top = `${topPct}%`;
    boxEl.style.left = `${leftPct}%`;
    boxEl.style.width = `${widthPct}%`;
    boxEl.style.height = `${heightPct}%`;

    const tickEl = document.createElement("span");
    tickEl.className = xmax > 880 ? "sheet-tick inside-right" : "sheet-tick";
    tickEl.textContent = `Q${qNum} ${isCorrect ? "✓" : "✗"}`;
    boxEl.appendChild(tickEl);

    boxEl.addEventListener("click", (e) => {
      e.stopPropagation();
      highlightAnnotation(idx);
      playQuestionAudio(ann, qNum);
    });

    annotationOverlayEl.appendChild(boxEl);

    // 2. Build Margin Gutter Note Card
    if (marginNotesTrackEl) {
      const noteEl = document.createElement("div");
      noteEl.className = `margin-note ${isCorrect ? "ok" : ""}`;
      noteEl.id = `margin-note-${idx}`;

      const ansBadge = isCorrect
        ? (ann.student_answer ? `Ans: ${escapeHtml(ann.student_answer)}` : "1 / 1")
        : (ann.expected_answer ? `Ans: ${escapeHtml(ann.expected_answer)}` : "0 / 1");

      const noteText = escapeHtml(ann.teacher_note || (isCorrect ? "Correct!" : "Needs review"));
      noteEl.innerHTML = `
        <div class="margin-note-head">
          <span>Q${qNum}</span>
          <span class="margin-note-status">${isCorrect ? "✓ Correct" : "✗ Error"} · ${ansBadge}</span>
        </div>
        <div class="margin-note-hand">${noteText}</div>
      `;

      noteEl.addEventListener("click", (e) => {
        e.stopPropagation();
        highlightAnnotation(idx);
        playQuestionAudio(ann, qNum);
      });

      marginNotesTrackEl.appendChild(noteEl);
      marginItems.push({
        el: noteEl,
        desiredTop: Math.max(8, Math.round((ymin / 1000) * imgHeight))
      });
    }
  });

  // Collision-free vertical layout in the margin gutter
  if (marginNotesTrackEl && marginItems.length > 0) {
    marginItems.sort((a, b) => a.desiredTop - b.desiredTop);
    let nextMinTop = 8;
    marginItems.forEach(item => {
      const cardTop = Math.max(item.desiredTop, nextMinTop);
      item.el.style.top = `${cardTop}px`;
      const h = item.el.offsetHeight || 68;
      nextMinTop = cardTop + h + 8;
    });
    marginNotesTrackEl.style.minHeight = `${Math.max(imgHeight, nextMinTop + 8)}px`;
  }
}

function updateSelectedFocusCard(ann, idx) {
  if (!selectedFocusCardEl || !ann) return;
  const isCorrect = ann.status === "correct";
  const qNum = ann.question_number || (idx + 1);
  selectedFocusCardEl.style.display = "block";
  selectedFocusCardEl.className = `selected-focus-card ${isCorrect ? "ok" : ""}`;

  const ansLine = isCorrect
    ? (ann.student_answer ? `Answer: <strong>${escapeHtml(ann.student_answer)}</strong>` : "Correct solution")
    : `Student: <strong>${escapeHtml(ann.student_answer || "N/A")}</strong>${ann.expected_answer ? ` · Expected: <strong>${escapeHtml(ann.expected_answer)}</strong>` : ""}`;

  selectedFocusCardEl.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
      <strong>Focused: Question ${qNum}</strong>
      <button type="button" class="nav-btn nav-btn-sm" id="btn-focus-listen">🔊 Listen</button>
    </div>
    <div style="color:${isCorrect ? 'var(--green)' : 'var(--red)'};font-weight:600;margin-bottom:4px;">${escapeHtml(ann.teacher_note || "")}</div>
    <div style="font-size:11px;color:var(--muted);">${ansLine}</div>
  `;

  const focusListenBtn = document.getElementById("btn-focus-listen");
  if (focusListenBtn) {
    focusListenBtn.addEventListener("click", () => {
      playQuestionAudio(ann, qNum, focusListenBtn);
    });
  }
}

function highlightAnnotation(index) {
  activeAnnotationIndex = index;
  document.querySelectorAll(".correction-box, .correct-box").forEach(b => b.classList.remove("active"));
  const target = document.getElementById(`box-ann-${index}`);
  if (target) {
    target.classList.add("active");
  }

  document.querySelectorAll(".margin-note").forEach(m => m.classList.remove("active"));
  const targetMargin = document.getElementById(`margin-note-${index}`);
  if (targetMargin) {
    targetMargin.classList.add("active");
  }

  // Also highlight corresponding question card in right panel
  document.querySelectorAll(".question-card").forEach(c => c.classList.remove("active"));
  const targetCard = document.getElementById(`q-card-${index}`);
  if (targetCard) {
    targetCard.classList.add("active");
    targetCard.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  const anns = getActiveAnnotations();
  if (anns[index]) {
    updateSelectedFocusCard(anns[index], index);
  }
}

// Re-draw on window resize so coordinates scale with image
window.addEventListener("resize", () => {
  if (currentWorksheetData) {
    drawAnnotations(getActiveAnnotations());
    highlightAnnotation(activeAnnotationIndex);
  }
});

// Update live transcript panel for current selected language
function updateTranscriptForLanguage() {
  if (!currentWorksheetData) return;
  let script = currentWorksheetData.voice_script || "";
  if (currentSelectedLang === "hi" && currentWorksheetData.voice_script_hi) {
    script = currentWorksheetData.voice_script_hi;
  } else if (currentSelectedLang === "mr" && currentWorksheetData.voice_script_mr) {
    script = currentWorksheetData.voice_script_mr;
  }
  transcriptBodyEl.innerHTML = `<p>${script}</p>`;
}

// Intelligent Neural & Natural Voice Selection (English Female/Male, Hindi Male, Marathi Female)
function getBestVoiceForSelection(personaId, langCode) {
  if (!window.speechSynthesis) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices || !voices.length) return null;

  const isRobotic = (v) => /desktop|george|susan|hazel|hedda/i.test(v.name);

  if (langCode === "hi") {
    // Hindi - शिक्षक Male (Madhur / Hemant / Male Hindi)
    const maleHindi = voices.find(v => (v.lang.startsWith("hi") || /hindi/i.test(v.name)) && (/madhur/i.test(v.name) || /male/i.test(v.name) || /man/i.test(v.name) || /hemant/i.test(v.name)));
    if (maleHindi) return maleHindi;

    const anyHindi = voices.find(v => v.lang.startsWith("hi") || /hindi/i.test(v.name));
    if (anyHindi) return anyHindi;

    const indianVoice = voices.find(v => (v.lang.includes("IN") || /india/i.test(v.name)) && !isRobotic(v));
    if (indianVoice) return indianVoice;
  }

  if (langCode === "mr") {
    // Marathi - शिक्षिका Female
    const femaleMarathi = voices.find(v => (v.lang.startsWith("mr") || /marathi/i.test(v.name)) && (/aarohi/i.test(v.name) || /female/i.test(v.name) || /woman/i.test(v.name) || /natural/i.test(v.name)));
    if (femaleMarathi) return femaleMarathi;

    const anyMarathi = voices.find(v => v.lang.startsWith("mr") || /marathi/i.test(v.name));
    if (anyMarathi) return anyMarathi;

    // Devanagari Hindi female fallback (Swara / Google Hindi)
    const devanagariFemale = voices.find(v => (v.lang.startsWith("hi") || /hindi/i.test(v.name)) && (/swara/i.test(v.name) || /female/i.test(v.name) || /google/i.test(v.name) || /natural/i.test(v.name)));
    if (devanagariFemale) return devanagariFemale;

    const anyHindi = voices.find(v => v.lang.startsWith("hi") || /hindi/i.test(v.name));
    if (anyHindi) return anyHindi;
  }

  // English - Male
  if (personaId === "en-male") {
    const naturalMaleEn = voices.find(v => v.lang.startsWith("en") && (/guy/i.test(v.name) || /male/i.test(v.name) || /man/i.test(v.name) || /ravi/i.test(v.name) || /mark/i.test(v.name) || /david/i.test(v.name)));
    if (naturalMaleEn) return naturalMaleEn;
  }

  // English - Female (Jenny / Aria / Google US / Samantha)
  const naturalFemaleEn = voices.find(v => v.lang.startsWith("en") && (/jenny/i.test(v.name) || /aria/i.test(v.name) || /samantha/i.test(v.name) || /female/i.test(v.name) || /zira/i.test(v.name)));
  if (naturalFemaleEn) return naturalFemaleEn;

  const anyEn = voices.find(v => v.lang.startsWith("en") && !isRobotic(v));
  if (anyEn) return anyEn;

  return voices.find(v => v.lang.startsWith("en")) || voices[0];
}

// Helper: Convert Base64 Audio to Native Blob URL (Fastest, zero-copy native browser playback)
function base64ToBlobUrl(base64Data, mimeType = "audio/mp3") {
  const binaryString = atob(base64Data);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType });
  return URL.createObjectURL(blob);
}

// Universal Voice Synthesis Engine (Server Native MP3 Streaming + Local Fallback)
async function speakText(text, targetLang, targetVoice, directAudioUrl, customTitle = null) {
  stopVoice();
  if (!text && !directAudioUrl) return;

  const lang = targetLang || currentSelectedLang || "en";
  const voiceId = targetVoice || currentSelectedVoiceId || "en-male";

  // Visual state: Indicate speaking & animate waveform
  if (pulseIndicatorEl) pulseIndicatorEl.classList.add("active");
  if (waveformBoxEl) waveformBoxEl.classList.add("playing");
  if (voiceStatusEl) voiceStatusEl.textContent = "Speaking...";
  if (btnStopVoiceEl) btnStopVoiceEl.disabled = false;
  if (btnPlayVoiceEl) btnPlayVoiceEl.disabled = true;
  if (voiceBtnIconEl) voiceBtnIconEl.textContent = "🔊";
  if (voiceBtnTextEl) voiceBtnTextEl.textContent = "Teacher Explaining...";

  const audioControlBarEl = document.getElementById("audio-control-bar");
  const audioBannerTitleEl = document.getElementById("audio-banner-title");
  if (audioControlBarEl) audioControlBarEl.classList.add("playing");
  if (audioBannerTitleEl) {
    audioBannerTitleEl.textContent = customTitle || "🔊 Teacher Explaining...";
  }

  // Check for pre-cached static MP3 (lightning fast, zero network lag, zero tunnel drops)
  let staticUrl = directAudioUrl;
  if (!staticUrl && currentSampleId === "user_math_photo.jpg") {
    if (text.includes("problem 3") || text.includes("नमस्ते") || text.includes("नमस्कार")) {
      staticUrl = `/audio/walkthrough_${voiceId}.mp3`;
    }
  }

  if (staticUrl) {
    if (currentAudioElement) {
      try {
        currentAudioElement.pause();
        currentAudioElement.currentTime = 0;
      } catch (_) {}
    }
    currentAudioElement = new Audio(staticUrl);
    currentAudioElement.onplay = () => {
      if (voiceStatusEl) voiceStatusEl.textContent = "Speaking...";
      if (waveformBoxEl) waveformBoxEl.classList.add("playing");
      if (pulseIndicatorEl) pulseIndicatorEl.classList.add("active");
      if (btnStopVoiceEl) btnStopVoiceEl.disabled = false;
      if (btnPlayVoiceEl) btnPlayVoiceEl.disabled = true;
      if (voiceBtnIconEl) voiceBtnIconEl.textContent = "🔊";
      if (voiceBtnTextEl) voiceBtnTextEl.textContent = "Teacher Explaining...";
      const bar = document.getElementById("audio-control-bar");
      const title = document.getElementById("audio-banner-title");
      if (bar) bar.classList.add("playing");
      if (title && customTitle) title.textContent = customTitle;
    };
    currentAudioElement.onended = () => resetVoiceUI();
    currentAudioElement.onerror = () => resetVoiceUI();

    try {
      await currentAudioElement.play();
      return;
    } catch (playErr) {
      console.warn("Static audio play() blocked by browser autoplay policy:", playErr);
      if (voiceStatusEl) voiceStatusEl.textContent = "Click Play 🔊";
      if (pulseIndicatorEl) pulseIndicatorEl.classList.remove("active");
      if (waveformBoxEl) waveformBoxEl.classList.remove("playing");
      if (btnPlayVoiceEl) {
        btnPlayVoiceEl.style.display = "inline-flex";
        btnPlayVoiceEl.classList.add("pulse-attention");
      }
      if (btnStopVoiceEl) btnStopVoiceEl.style.display = "none";
      return;
    }
  }

  // 1. Try High-Quality Server Native Speech (guarantees authentic Hindi, Marathi, and English voice without OS dependency)
  try {
    const res = await fetch("/api/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: text,
        language: lang,
        voice_name: voiceId,
        api_key: apiKey
      })
    });
    if (res.ok) {
      const data = await res.json();
      if (data && data.telemetry && window.InkGradeFirebase && window.InkGradeFirebase.getUser()) {
        window.InkGradeFirebase.logGenerationCost({
          type: "voice",
          portal: new URLSearchParams(window.location.search).get("role") || "viewer",
          modelOrVoice: data.telemetry.voice || voiceId,
          chars: data.telemetry.chars || text.length,
          costUsd: parseFloat(String(data.telemetry.cost_usd || "0").replace("$", "")) || 0,
          latencySec: data.telemetry.latency_sec || 0,
          cached: Boolean(data.telemetry.cached)
        }).catch(() => {});
      }
      if (data.audio_base64) {
        if (currentAudioElement) {
          try {
            currentAudioElement.pause();
            currentAudioElement.currentTime = 0;
          } catch (_) {}
        }

        const blobUrl = base64ToBlobUrl(data.audio_base64, data.mime_type || "audio/mp3");
        currentAudioElement = new Audio(blobUrl);

        currentAudioElement.onplay = () => {
          if (voiceStatusEl) voiceStatusEl.textContent = "Speaking...";
          if (waveformBoxEl) waveformBoxEl.classList.add("playing");
          if (pulseIndicatorEl) pulseIndicatorEl.classList.add("active");
          if (btnStopVoiceEl) btnStopVoiceEl.disabled = false;
          if (btnPlayVoiceEl) btnPlayVoiceEl.disabled = true;
          if (voiceBtnIconEl) voiceBtnIconEl.textContent = "🔊";
          if (voiceBtnTextEl) voiceBtnTextEl.textContent = "Teacher Explaining...";
        };

        currentAudioElement.onended = () => {
          URL.revokeObjectURL(blobUrl);
          resetVoiceUI();
        };

        currentAudioElement.onerror = (e) => {
          console.warn("Audio element playback error:", e);
          URL.revokeObjectURL(blobUrl);
          resetVoiceUI();
        };

        try {
          await currentAudioElement.play();
          return;
        } catch (playErr) {
          console.warn("Audio play() blocked by browser autoplay policy:", playErr);
          // Browser requires user interaction: show clear prompt!
          if (voiceStatusEl) voiceStatusEl.textContent = "Click Play 🔊";
          if (pulseIndicatorEl) pulseIndicatorEl.classList.remove("active");
          if (waveformBoxEl) waveformBoxEl.classList.remove("playing");
          if (btnPlayVoiceEl) {
            btnPlayVoiceEl.style.display = "inline-flex";
            btnPlayVoiceEl.classList.add("pulse-attention");
          }
          if (btnStopVoiceEl) btnStopVoiceEl.style.display = "none";
          return;
        }
      }
    }
  } catch (err) {
    console.warn("Server TTS fetch failed, checking browser speech synthesis fallback:", err);
  }

  // 2. Client-side SpeechSynthesis Fallback
  if (!window.speechSynthesis) {
    resetVoiceUI();
    return;
  }

  currentSpeechUtterance = new SpeechSynthesisUtterance(text);
  currentSpeechUtterance.rate = (lang === "hi" || lang === "mr") ? 0.94 : (voiceId === "en-male" ? 1.0 : 0.98);
  currentSpeechUtterance.pitch = (voiceId === "en-male" || voiceId === "hi-male") ? 0.95 : 1.05;

  const voice = getBestVoiceForSelection(voiceId, lang);
  if (voice) {
    currentSpeechUtterance.voice = voice;
    currentSpeechUtterance.lang = voice.lang;
  } else {
    currentSpeechUtterance.lang = lang === "hi" ? "hi-IN" : (lang === "mr" ? "mr-IN" : "en-US");
  }

  currentSpeechUtterance.onstart = () => {
    if (voiceStatusEl) voiceStatusEl.textContent = "Speaking...";
    if (waveformBoxEl) waveformBoxEl.classList.add("playing");
    if (pulseIndicatorEl) pulseIndicatorEl.classList.add("active");
  };

  currentSpeechUtterance.onend = () => resetVoiceUI();
  currentSpeechUtterance.onerror = (e) => {
    console.warn("Speech synthesis error event:", e);
    resetVoiceUI();
  };

  setTimeout(() => {
    try {
      window.speechSynthesis.speak(currentSpeechUtterance);
    } catch (_) {
      resetVoiceUI();
    }
  }, 40);
}

function stopVoice() {
  if (currentAudioElement) {
    try {
      currentAudioElement.pause();
      currentAudioElement.currentTime = 0;
    } catch (_) {}
    currentAudioElement = null;
  }
  if (window.speechSynthesis) {
    try {
      window.speechSynthesis.cancel();
    } catch (_) {}
  }
  resetVoiceUI();
}

function resetVoiceUI() {
  if (voiceStatusEl) voiceStatusEl.textContent = "Ready";
  if (pulseIndicatorEl) pulseIndicatorEl.classList.remove("active");
  if (waveformBoxEl) waveformBoxEl.classList.remove("playing");
  if (btnStopVoiceEl) btnStopVoiceEl.disabled = true;
  if (btnPlayVoiceEl) {
    btnPlayVoiceEl.disabled = false;
    btnPlayVoiceEl.classList.remove("pulse-attention");
  }
  if (voiceBtnIconEl) voiceBtnIconEl.textContent = "▶";
  if (voiceBtnTextEl) voiceBtnTextEl.textContent = "Listen to Teacher Feedback";

  const audioControlBarEl = document.getElementById("audio-control-bar");
  if (audioControlBarEl) audioControlBarEl.classList.remove("playing");
  const audioBannerTitleEl = document.getElementById("audio-banner-title");
  if (audioBannerTitleEl) audioBannerTitleEl.textContent = "Click 🔊 Listen on any question";

  document.querySelectorAll(".btn-listen-q").forEach(b => b.classList.remove("playing"));
}

// Two-way Voice & Paper-Aware Teacher Chatbot
async function askTeacherFollowUp(questionText) {
  if (!questionText || !questionText.trim() || !currentWorksheetData) return;
  const query = questionText.trim();
  talkBackInputEl.value = "";

  const chatContainer = document.getElementById("chat-messages");
  if (chatContainer) {
    chatContainer.innerHTML += `
      <div class="chat-msg student-msg">
        <div class="msg-avatar">🧑</div>
        <div class="msg-bubble">
          <div class="msg-text">${escapeHtml(query)}</div>
        </div>
      </div>
    `;
    chatContainer.scrollTop = chatContainer.scrollHeight;
  }

  // Switch to Chat Tab if not currently active
  const tabBtnChat = document.getElementById("tab-btn-chat");
  const tabPanelChat = document.getElementById("tab-panel-chat");
  const tabBtnQuestions = document.getElementById("tab-btn-questions");
  const tabPanelQuestions = document.getElementById("tab-panel-questions");
  if (tabBtnChat && tabBtnQuestions && tabPanelChat && tabPanelQuestions) {
    tabBtnChat.classList.add("active");
    tabBtnQuestions.classList.remove("active");
    tabPanelChat.style.display = "flex";
    tabPanelQuestions.style.display = "none";
  }

  if (micStatusEl) micStatusEl.textContent = "Teacher is reviewing your paper...";
  if (btnSendQuestionEl) btnSendQuestionEl.disabled = true;

  const doFetch = window.InkGradeFirebase ? window.InkGradeFirebase.authFetch : fetch;
  try {
    const res = await doFetch("/api/ask-teacher", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        user_query: query,
        worksheet_context: currentWorksheetData,
        chat_history: chatHistory,
        api_key: apiKey,
        language: currentSelectedLang
      })
    });
    const result = await res.json();
    if (result && result.telemetry && window.InkGradeFirebase && window.InkGradeFirebase.getUser()) {
      window.InkGradeFirebase.logGenerationCost({
        type: "ask_teacher",
        portal: new URLSearchParams(window.location.search).get("role") || "viewer",
        modelOrVoice: result.telemetry.model_used || "gemini-flash",
        promptTokens: result.telemetry.prompt_tokens || 0,
        candidateTokens: result.telemetry.candidate_tokens || 0,
        totalTokens: result.telemetry.total_tokens || 0,
        costUsd: parseFloat(String(result.telemetry.cost_usd || "0").replace("$", "")) || 0
      }).catch(() => {});
    }
    const replyText = result.reply || "Let's review the notes on your worksheet!";

    // Save turn to chat history
    chatHistory.push({ role: "user", content: query });
    chatHistory.push({ role: "teacher", content: replyText });

    const teacherName = currentSelectedLang === "hi" ? "श्री वर्मा" : (currentSelectedLang === "mr" ? "सौ. कुलकर्णी" : "Mrs. Davis");
    if (chatContainer) {
      const msgId = "t-msg-" + Date.now();
      chatContainer.innerHTML += `
        <div class="chat-msg teacher-msg" id="${msgId}">
          <div class="msg-avatar">🧑‍🏫</div>
          <div class="msg-bubble">
            <div class="msg-author">${teacherName} • AI Teacher</div>
            <div class="msg-text">${escapeHtml(replyText)}</div>
            <div class="msg-footer">
              <button type="button" class="btn-read-msg" title="Read Aloud">🔊 Read Aloud</button>
            </div>
          </div>
        </div>
      `;
      chatContainer.scrollTop = chatContainer.scrollHeight;

      // Attach voice button to read aloud on demand
      const newMsg = document.getElementById(msgId);
      if (newMsg) {
        const readBtn = newMsg.querySelector(".btn-read-msg");
        if (readBtn) {
          readBtn.addEventListener("click", () => {
            speakText(replyText, currentSelectedLang, currentSelectedVoiceId, null, "🔊 Reading Teacher Reply...");
          });
        }
      }
    }
  } catch (err) {
    console.error("Ask teacher error:", err);
  } finally {
    if (micStatusEl) micStatusEl.textContent = "Press 🎙️ or type to ask about your exam paper";
    if (btnSendQuestionEl) btnSendQuestionEl.disabled = false;
  }
}

// Setup Tutor Tabs (Question Breakdown vs Paper-Aware Chat)
function setupTutorTabs() {
  const tabBtnQuestions = document.getElementById("tab-btn-questions");
  const tabBtnChat = document.getElementById("tab-btn-chat");
  const tabPanelQuestions = document.getElementById("tab-panel-questions");
  const tabPanelChat = document.getElementById("tab-panel-chat");

  if (tabBtnQuestions && tabBtnChat && tabPanelQuestions && tabPanelChat) {
    tabBtnQuestions.addEventListener("click", () => {
      tabBtnQuestions.classList.add("active");
      tabBtnChat.classList.remove("active");
      tabPanelQuestions.style.display = "flex";
      tabPanelChat.style.display = "none";
    });

    tabBtnChat.addEventListener("click", () => {
      tabBtnChat.classList.add("active");
      tabBtnQuestions.classList.remove("active");
      tabPanelChat.style.display = "flex";
      tabPanelQuestions.style.display = "none";
    });
  }

  // Suggestion Chips Click Handlers
  document.querySelectorAll(".chip-btn").forEach(chip => {
    chip.addEventListener("click", () => {
      const query = chip.dataset.query || chip.textContent;
      askTeacherFollowUp(query);
    });
  });
}

// Speech Recognition for Mic Button
function initSpeechRecognition() {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) {
    if (btnMicEl) btnMicEl.title = "Microphone not supported in this browser. Use text box!";
    return;
  }

  speechRecognition = new SpeechRec();
  speechRecognition.continuous = false;
  speechRecognition.interimResults = false;
  speechRecognition.lang = "en-US";

  speechRecognition.onstart = () => {
    if (btnMicEl) btnMicEl.classList.add("recording");
    if (micStatusEl) micStatusEl.textContent = "Listening... Speak your question now!";
  };

  speechRecognition.onresult = (event) => {
    const transcript = event.results[0][0].transcript;
    talkBackInputEl.value = transcript;
    askTeacherFollowUp(transcript);
  };

  speechRecognition.onerror = (e) => {
    console.warn("Speech recognition error:", e);
    if (btnMicEl) btnMicEl.classList.remove("recording");
    if (micStatusEl) micStatusEl.textContent = "Speech recognition stopped.";
  };

  speechRecognition.onend = () => {
    if (btnMicEl) btnMicEl.classList.remove("recording");
    if (micStatusEl) micStatusEl.textContent = "Press 🎙️ or type to ask about your exam paper";
  };
}

// Setup Event Listeners
function setupEventListeners() {
  setupTutorTabs();

  // Voice Controls (Stop button in active banner)
  if (btnStopVoiceEl) {
    btnStopVoiceEl.addEventListener("click", stopVoice);
  }
  if (btnPlayVoiceEl) {
    btnPlayVoiceEl.addEventListener("click", () => {
      if (currentWorksheetData) {
        let script = currentWorksheetData.voice_script || "";
        const directAudioUrl = `/audio/walkthrough_${currentSelectedVoiceId}.mp3`;
        speakText(script, currentSelectedLang, currentSelectedVoiceId, directAudioUrl);
      }
    });
  }

  // Voice Persona and Language Selector Dropdown (Silent on change - strictly NO auto-play)
  if (voicePersonaSelectEl) {
    voicePersonaSelectEl.addEventListener("change", (e) => {
      const selectedVal = e.target.value;
      currentSelectedVoiceId = selectedVal;
      const avatarEl = document.getElementById("tutor-avatar");
      const nameEl = document.getElementById("tutor-name");

      if (selectedVal === "en-male") {
        currentSelectedLang = "en";
        if (avatarEl) avatarEl.textContent = "🧑‍🏫";
        if (nameEl) nameEl.textContent = "Coach Guy";
      } else if (selectedVal === "en-female") {
        currentSelectedLang = "en";
        if (avatarEl) avatarEl.textContent = "👩‍🏫";
        if (nameEl) nameEl.textContent = "Mrs. Davis";
      } else if (selectedVal === "hi-male") {
        currentSelectedLang = "hi";
        if (avatarEl) avatarEl.textContent = "👨‍🏫";
        if (nameEl) nameEl.textContent = "श्री वर्मा (Hindi)";
      } else if (selectedVal === "mr-female") {
        currentSelectedLang = "mr";
        if (avatarEl) avatarEl.textContent = "👩‍🏫";
        if (nameEl) nameEl.textContent = "सौ. कुलकर्णी (Marathi)";
      }

      if (speechRecognition) {
        speechRecognition.lang = currentSelectedLang === "hi" ? "hi-IN" : (currentSelectedLang === "mr" ? "mr-IN" : "en-US");
      }
      // NOTE: Strictly silent! No auto-playing greeting.
    });
  }

  // Add Page Button in Multi-Page Tab Bar
  const btnAddPage = document.getElementById("btn-add-page");
  if (btnAddPage) {
    btnAddPage.addEventListener("click", () => {
      fileInputEl.click();
    });
  }

  // Talk-Back Q&A
  if (btnSendQuestionEl) {
    btnSendQuestionEl.addEventListener("click", () => {
      askTeacherFollowUp(talkBackInputEl.value);
    });
  }

  if (talkBackInputEl) {
    talkBackInputEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        askTeacherFollowUp(talkBackInputEl.value);
      }
    });
  }

  if (btnMicEl) {
    btnMicEl.addEventListener("click", () => {
      if (!speechRecognition) {
        alert("Microphone recognition is not supported in this browser. Please type your question in the text box.");
        return;
      }
      stopVoice();
      speechRecognition.start();
    });
  }

  // Binder Drawer & Header Sheet Switcher
  const btnToggleBinder = document.getElementById("btn-toggle-binder");
  const btnCloseBinder = document.getElementById("btn-close-binder");
  const btnRestoreSamples = document.getElementById("btn-restore-samples");
  const btnToggleMarkings = document.getElementById("btn-toggle-markings");
  const btnDeleteActive = document.getElementById("btn-delete-active-sheet");

  if (btnToggleBinder) {
    btnToggleBinder.addEventListener("click", () => {
      if (binderDrawerEl && binderDrawerEl.classList.contains("open")) {
        closeBinderDrawer();
      } else {
        openBinderDrawer();
      }
    });
  }
  if (btnCloseBinder) btnCloseBinder.addEventListener("click", closeBinderDrawer);
  if (binderBackdropEl) binderBackdropEl.addEventListener("click", closeBinderDrawer);
  if (btnRestoreSamples) btnRestoreSamples.addEventListener("click", restoreDefaultSamples);

  if (sheetSelectEl) {
    sheetSelectEl.addEventListener("change", (e) => {
      const selectedId = e.target.value;
      const item = assignmentsList.find(a => a.id === selectedId);
      if (item) {
        selectAssignment(item.id, item.title);
      }
    });
  }

  if (btnToggleMarkings) {
    btnToggleMarkings.addEventListener("click", () => {
      markingsVisible = !markingsVisible;
      if (annotationOverlayEl) {
        annotationOverlayEl.classList.toggle("hidden-markings", !markingsVisible);
      }
      btnToggleMarkings.textContent = markingsVisible ? "Markings: ON" : "Markings: OFF";
    });
  }

  if (btnDeleteActive) {
    btnDeleteActive.addEventListener("click", () => {
      if (currentSampleId) {
        deleteAssignment(currentSampleId);
      }
    });
  }

  // Header and Empty State Upload Buttons
  const btnHeaderUpload = document.getElementById("btn-header-upload");
  if (btnHeaderUpload) btnHeaderUpload.addEventListener("click", () => openBinderDrawer());

  const btnEmptyUpload = document.getElementById("btn-empty-upload");
  if (btnEmptyUpload) btnEmptyUpload.addEventListener("click", () => openBinderDrawer());

  // Upload & File Browser Controls (Pinned Left) - Multi-Page File Selection
  const btnBrowseFile = document.getElementById("btn-browse-file");
  if (btnBrowseFile) {
    btnBrowseFile.addEventListener("click", (e) => {
      e.stopPropagation();
      fileInputEl.click();
    });
  }

  const cameraInputEl = document.getElementById("camera-input");
  const btnCameraSnap = document.getElementById("btn-camera-snap");
  if (btnCameraSnap && cameraInputEl) {
    btnCameraSnap.addEventListener("click", (e) => {
      e.stopPropagation();
      cameraInputEl.click();
    });
    cameraInputEl.addEventListener("change", (e) => {
      if (e.target.files && e.target.files.length > 0) {
        gradeUploadedFiles(e.target.files);
      }
    });
  }

  // File Input and DropZone - Supports 1 or Multiple Files
  fileInputEl.addEventListener("change", (e) => {
    if (e.target.files && e.target.files.length > 0) {
      gradeUploadedFiles(e.target.files);
    }
  });

  dropZoneEl.addEventListener("click", () => fileInputEl.click());

  dropZoneEl.addEventListener("dragover", (e) => {
    e.preventDefault();
    dropZoneEl.classList.add("dragover");
  });

  dropZoneEl.addEventListener("dragleave", () => {
    dropZoneEl.classList.remove("dragover");
  });

  dropZoneEl.addEventListener("drop", (e) => {
    e.preventDefault();
    dropZoneEl.classList.remove("dragover");
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      gradeUploadedFiles(e.dataTransfer.files);
    }
  });

  // Question Paper / Marking Scheme Upload Controls
  const qpFileEl = document.getElementById("qp-file-input");
  const btnBrowseQp = document.getElementById("btn-browse-qp");
  const btnQpClear = document.getElementById("btn-qp-clear");
  const qpDropZoneEl = document.getElementById("qp-drop-zone");

  function setQuestionPaper(file) {
    if (!file) return;
    selectedQuestionPaperFile = file;
    const idleView = document.getElementById("qp-idle-view");
    const attachedView = document.getElementById("qp-attached-view");
    const nameEl = document.getElementById("qp-file-name");
    const sizeEl = document.getElementById("qp-file-size");
    const clearBtn = document.getElementById("btn-qp-clear");

    if (idleView) idleView.style.display = "none";
    if (attachedView) attachedView.style.display = "flex";
    if (clearBtn) clearBtn.style.display = "inline-block";
    if (nameEl) nameEl.textContent = file.name;
    if (sizeEl) {
      const kb = Math.round(file.size / 1024);
      sizeEl.textContent = kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${kb} KB`;
    }
  }

  function clearQuestionPaper() {
    selectedQuestionPaperFile = null;
    const idleView = document.getElementById("qp-idle-view");
    const attachedView = document.getElementById("qp-attached-view");
    const clearBtn = document.getElementById("btn-qp-clear");
    const qpStatusPill = document.getElementById("qp-status-pill");

    if (idleView) idleView.style.display = "flex";
    if (attachedView) attachedView.style.display = "none";
    if (clearBtn) clearBtn.style.display = "none";
    if (qpStatusPill) qpStatusPill.style.display = "none";
    if (qpFileEl) qpFileEl.value = "";
  }

  if (btnBrowseQp && qpFileEl) {
    btnBrowseQp.addEventListener("click", (e) => {
      e.stopPropagation();
      qpFileEl.click();
    });
  }

  if (qpFileEl) {
    qpFileEl.addEventListener("change", (e) => {
      if (e.target.files && e.target.files.length > 0) {
        setQuestionPaper(e.target.files[0]);
      }
    });
  }

  if (btnQpClear) {
    btnQpClear.addEventListener("click", (e) => {
      e.stopPropagation();
      clearQuestionPaper();
    });
  }

  if (qpDropZoneEl) {
    qpDropZoneEl.addEventListener("click", (e) => {
      if (e.target !== btnBrowseQp && e.target !== btnQpClear) {
        if (qpFileEl) qpFileEl.click();
      }
    });
    qpDropZoneEl.addEventListener("dragover", (e) => {
      e.preventDefault();
      qpDropZoneEl.classList.add("dragover");
    });
    qpDropZoneEl.addEventListener("dragleave", () => {
      qpDropZoneEl.classList.remove("dragover");
    });
    qpDropZoneEl.addEventListener("drop", (e) => {
      e.preventDefault();
      qpDropZoneEl.classList.remove("dragover");
      if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        setQuestionPaper(e.dataTransfer.files[0]);
      }
    });
  }

  // Zoom Fit Button - Toggles comfortable fit to screen so entire sheet & telemetry are visible
  const btnZoomFitEl = document.getElementById("btn-zoom-fit");
  let isFitMode = false;
  if (btnZoomFitEl) {
    btnZoomFitEl.addEventListener("click", () => {
      isFitMode = !isFitMode;
      const imgEl = document.getElementById("sheet-image");
      if (isFitMode) {
        btnZoomFitEl.textContent = "100%";
        btnZoomFitEl.title = "View Full Resolution";
        if (imgEl) {
          imgEl.style.maxHeight = "68vh";
          imgEl.style.width = "auto";
        }
      } else {
        btnZoomFitEl.textContent = "Fit";
        btnZoomFitEl.title = "Fit to Screen";
        if (imgEl) {
          imgEl.style.maxHeight = "";
          imgEl.style.width = "";
        }
      }
      requestAnimationFrame(() => {
        if (currentWorksheetData) {
          drawAnnotations(getActiveAnnotations());
          highlightAnnotation(activeAnnotationIndex);
        }
      });
    });
  }

  // API Key Modal
  btnApiKeyEl.addEventListener("click", () => {
    inputApiKeyEl.value = apiKey;
    apiModalEl.style.display = "flex";
  });

  btnCloseModalEl.addEventListener("click", () => {
    apiModalEl.style.display = "none";
    pendingUploadFile = null;
  });

  btnSaveKeyEl.addEventListener("click", async () => {
    apiKey = inputApiKeyEl.value.trim();
    try {
      if (apiKey) {
        sessionStorage.setItem("inkgrade_session_gemini_key", apiKey);
      } else {
        sessionStorage.removeItem("inkgrade_session_gemini_key");
      }
    } catch (_) {}

    // Attempt secure server-side save into gitignored .env when Super Admin or localhost
    if (apiKey) {
      try {
        const doFetch = (window.InkGradeFirebase && window.InkGradeFirebase.authFetch) ? window.InkGradeFirebase.authFetch : fetch;
        const saveRes = await doFetch("/api/settings/gemini-key", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ api_key: apiKey })
        });
        if (saveRes.ok) {
          serverHasApiKey = true;
        }
      } catch (_) {}
    }

    updateApiKeyDisplay();
    apiModalEl.style.display = "none";

    // If an upload was waiting on API key, grade it immediately!
    if (pendingUploadFile) {
      const fileToGrade = pendingUploadFile;
      pendingUploadFile = null;
      gradeUploadedFile(fileToGrade);
    } else if (currentSampleId) {
      gradeSampleSheet(currentSampleId, activeSheetNameEl.textContent);
    }
  });

  btnClearKeyEl.addEventListener("click", () => {
    apiKey = "";
    try { sessionStorage.removeItem("inkgrade_session_gemini_key"); } catch (_) {}
    updateApiKeyDisplay();
    apiModalEl.style.display = "none";
    pendingUploadFile = null;
  });
}

// Eagerly pre-load browser voices for instant Natural Speech response
if (typeof window !== "undefined" && window.speechSynthesis) {
  window.speechSynthesis.onvoiceschanged = () => {
    if (window.speechSynthesis.getVoices) {
      window.speechSynthesis.getVoices();
    }
  };
}
