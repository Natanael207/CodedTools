const $ = (selector) => document.querySelector(selector);
const views = {
  home: $("#home-view"),
  settings: $("#settings-view"),
  editor: $("#editor-view"),
  question: $("#question-view")
};
const STORAGE = {
  files: "fragen.enabledFiles.v1",
  mode: "fragen.randomMode.v1",
  queues: "fragen.semiQueues.v1",
  customFiles: "fragen.customFiles.v1"
};
let manifest = [];
let questions = [];
let currentQuestion = null;
let showingAnswer = false;
let editorQuestions = [];
let editorFilename = "fragen.json";

const memoryStore = {};
function readJSON(key, fallback) {
  try {
    const value = localStorage.getItem(key);
    if (value !== null) return JSON.parse(value);
  } catch {}
  return Object.prototype.hasOwnProperty.call(memoryStore, key) ? memoryStore[key] : fallback;
}
function saveJSON(key, value) {
  memoryStore[key] = value;
  try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
}
function routeName() {
  if (location.hash === "#einstellungen") return "settings";
  if (location.hash === "#fragenerstellen") return "editor";
  return "home";
}
function renderRoute() {
  const route = routeName();
  Object.entries(views).forEach(([name, element]) => element.classList.toggle("hidden", name !== route));
  $("#settings-button").classList.toggle("hidden", route !== "home");
  $("#editor-button").classList.toggle("hidden", route !== "home");
  $("#back-button").classList.toggle("hidden", route === "home");
}
function go(hash = "") {
  if (location.hash === hash) renderRoute();
  else location.hash = hash;
}
$("#settings-button").addEventListener("click", () => go("#einstellungen"));
$("#editor-button").addEventListener("click", () => go("#fragenerstellen"));
$("#back-button").addEventListener("click", () => go(""));
window.addEventListener("hashchange", renderRoute);

async function loadManifest() {
  if (window.STANDALONE_MODE) {
    const custom = readJSON(STORAGE.customFiles, {});
    const embedded = Object.keys(window.STANDALONE_FILES || {}).map(file => ({ file, title: file }));
    const imported = Object.keys(custom).map(key => ({ file: `local:${key}`, title: key }));
    manifest = [...embedded, ...imported];
    $("#standalone-import").classList.remove("hidden");
  } else {
    try {
      const response = await fetch("./fragen/manifest.json", { cache: "no-store" });
      if (!response.ok) throw new Error("manifest.json konnte nicht geladen werden");
      const data = await response.json();
      manifest = Array.isArray(data) ? data : (data.files || []);
      manifest = manifest.filter(item => typeof item === "string" || item && item.file)
        .map(item => typeof item === "string" ? { file: item, title: item } : { file: item.file, title: item.title || item.file });
    } catch (error) {
      $("#settings-message").textContent = "Die Fragensammlungen konnten nicht geladen werden. Bitte über einen lokalen Webserver öffnen.";
      manifest = [];
    }
  }
  renderFileList();
  populateTemplateSelect();
}
function enabledFiles() {
  const saved = readJSON(STORAGE.files, {});
  return manifest.filter(item => saved[item.file] !== false);
}
function renderFileList() {
  const list = $("#file-list");
  list.replaceChildren();
  const enabled = readJSON(STORAGE.files, {});
  if (!manifest.length) {
    const p = document.createElement("p");
    p.className = "subtle";
    p.textContent = "Noch keine Dateien eingetragen. Ergänze fragen/manifest.json.";
    list.append(p); return;
  }
  manifest.forEach(item => {
    const label = document.createElement("label");
    label.className = "file-toggle";
    const title = document.createElement("span");
    title.textContent = item.title;
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = enabled[item.file] !== false;
    input.setAttribute("aria-label", `${item.title} aktivieren`);
    input.addEventListener("change", () => {
      const state = readJSON(STORAGE.files, {});
      state[item.file] = input.checked;
      saveJSON(STORAGE.files, state);
    });
    label.append(title, input);
    list.append(label);
  });
}
$("#random-mode").checked = readJSON(STORAGE.mode, "semi") === "random";
$("#random-mode").addEventListener("change", (event) => {
  saveJSON(STORAGE.mode, event.target.checked ? "random" : "semi");
  $("#mode-description").textContent = event.target.checked
    ? "Bei jeder Runde wird eine Frage unabhängig zufällig ausgewählt."
    : "Fragen werden gemischt und nacheinander gezeigt.";
});
if ($("#random-mode").checked) $("#mode-description").textContent = "Bei jeder Runde wird eine Frage unabhängig zufällig ausgewählt.";

function shuffle(array) {
  const result = [...array];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}
async function loadQuestionFile(item) {
  if (window.STANDALONE_MODE) {
    if (item.file.startsWith("local:")) {
      const custom = readJSON(STORAGE.customFiles, {});
      return custom[item.file.slice(6)]?.questions || [];
    }
    return (window.STANDALONE_FILES || {})[item.file] || [];
  }
  try {
    const response = await fetch(`./fragen/${encodeURIComponent(item.file)}`, { cache: "no-store" });
    if (!response.ok) return [];
    const data = await response.json();
    return Array.isArray(data) ? data : (data.questions || []);
  } catch { return []; }
}
async function getQuestionsForDifficulty(difficulty) {
  const active = enabledFiles();
  const results = await Promise.all(active.map(loadQuestionFile));
  return results.flat().filter(q =>
    q && q.schwierigkeit === difficulty &&
    typeof q.frage === "string" && typeof q.antwort === "string"
  );
}
function randomQuestion(pool, difficulty) {
  const mode = readJSON(STORAGE.mode, "semi");
  if (mode === "random") return pool[Math.floor(Math.random() * pool.length)];
  const queues = readJSON(STORAGE.queues, {});
  let queue = queues[difficulty] || [];
  const validIds = new Set(pool.map(q => JSON.stringify(q)));
  queue = queue.filter(id => validIds.has(id));
  if (!queue.length) queue = shuffle(pool.map(q => JSON.stringify(q)));
  const chosen = queue.shift();
  queues[difficulty] = queue;
  saveJSON(STORAGE.queues, queues);
  return pool.find(q => JSON.stringify(q) === chosen) || pool[Math.floor(Math.random() * pool.length)];
}
async function startQuestion(difficulty) {
  const pool = await getQuestionsForDifficulty(difficulty);
  if (!pool.length) {
    alert(`Keine aktiven Fragen mit der Schwierigkeit «${difficulty}» gefunden.`);
    return;
  }
  currentQuestion = randomQuestion(pool, difficulty);
  showingAnswer = false;
  $("#question-kicker").textContent = difficulty;
  $("#question-text").textContent = currentQuestion.frage;
  $("#answer-text").textContent = currentQuestion.antwort;
  $("#answer-area").classList.add("hidden");
  $("#question-hint").classList.remove("hidden");
  Object.values(views).forEach(element => element.classList.add("hidden"));
  views.question.classList.remove("hidden");
  $("#settings-button").classList.add("hidden");
  $("#editor-button").classList.add("hidden");
  $("#back-button").classList.add("hidden");
}
document.querySelectorAll(".difficulty-tile").forEach(button =>
  button.addEventListener("click", () => startQuestion(button.dataset.difficulty))
);
function questionClick() {
  if (!currentQuestion) return;
  if (!showingAnswer) {
    showingAnswer = true;
    $("#answer-area").classList.remove("hidden");
    $("#question-hint").classList.add("hidden");
  } else {
    currentQuestion = null;
    go("");
  }
}
$("#question-view").addEventListener("click", questionClick);
$("#question-view").addEventListener("keydown", event => {
  if (event.key === "Enter" || event.key === " ") { event.preventDefault(); questionClick(); }
});

function populateTemplateSelect() {
  const select = $("#template-select");
  select.innerHTML = '<option value="">Vorlage auswählen …</option>';
  manifest.forEach(item => {
    const option = document.createElement("option");
    option.value = item.file;
    option.textContent = item.title;
    select.append(option);
  });
}
function setEditorData(data, filename) {
  const parsed = Array.isArray(data) ? data : data.questions;
  if (!Array.isArray(parsed)) throw new Error("JSON muss ein Array von Fragen enthalten.");
  editorQuestions = parsed.map(q => ({
    frage: String(q.frage ?? ""),
    antwort: String(q.antwort ?? ""),
    schwierigkeit: ["einfach", "mittel", "schwer"].includes(q.schwierigkeit) ? q.schwierigkeit : "einfach"
  }));
  editorFilename = filename || "fragen.json";
  $("#download-name").value = editorFilename.replace(/\.json$/i, "") + ".json";
  renderEditor();
}
function renderEditor() {
  const container = $("#editor-questions");
  container.replaceChildren();
  editorQuestions.forEach((q, index) => {
    const card = document.createElement("article");
    card.className = "question-edit";
    const head = document.createElement("div");
    head.className = "question-edit-head";
    const title = document.createElement("span");
    title.textContent = `Frage ${index + 1}`;
    const remove = document.createElement("button");
    remove.className = "delete-question";
    remove.type = "button";
    remove.textContent = "Entfernen";
    remove.addEventListener("click", () => { editorQuestions.splice(index, 1); renderEditor(); });
    head.append(title, remove);
    const questionLabel = document.createElement("label");
    questionLabel.textContent = "Frage";
    const questionInput = document.createElement("textarea");
    questionInput.value = q.frage;
    questionInput.addEventListener("input", () => editorQuestions[index].frage = questionInput.value);
    questionLabel.append(questionInput);
    const answerLabel = document.createElement("label");
    answerLabel.textContent = "Antwort";
    const answerInput = document.createElement("textarea");
    answerInput.value = q.antwort;
    answerInput.addEventListener("input", () => editorQuestions[index].antwort = answerInput.value);
    answerLabel.append(answerInput);
    const difficultyLabel = document.createElement("label");
    difficultyLabel.textContent = "Schwierigkeit";
    const difficulty = document.createElement("select");
    ["einfach", "mittel", "schwer"].forEach(value => {
      const option = document.createElement("option");
      option.value = value; option.textContent = value;
      difficulty.append(option);
    });
    difficulty.value = q.schwierigkeit;
    difficulty.addEventListener("change", () => editorQuestions[index].schwierigkeit = difficulty.value);
    difficultyLabel.append(difficulty);
    card.append(head, questionLabel, answerLabel, difficultyLabel);
    container.append(card);
  });
}
$("#local-json").addEventListener("change", async event => {
  const file = event.target.files[0];
  if (!file) return;
  try { setEditorData(JSON.parse(await file.text()), file.name); $("#editor-message").textContent = `Geladen: ${file.name}`; }
  catch (error) { $("#editor-message").textContent = `Datei konnte nicht geladen werden: ${error.message}`; }
  event.target.value = "";
});
$("#template-select").addEventListener("change", async event => {
  const filename = event.target.value;
  if (!filename) return;
  try {
    const item = manifest.find(entry => entry.file === filename);
    if (!item) throw new Error("Datei nicht gefunden");
    setEditorData(await loadQuestionFile(item), item.title);
    $("#editor-message").textContent = `Vorlage geladen: ${filename}`;
  } catch (error) { $("#editor-message").textContent = `Vorlage konnte nicht geladen werden: ${error.message}`; }
  event.target.value = "";
});
$("#new-file").addEventListener("click", () => {
  if (editorQuestions.length && !window.confirm("Möchtest du wirklich alle Fragen löschen?")) return;
  setEditorData([], "fragen.json");
  $("#editor-message").textContent = "Leere Fragensammlung erstellt.";
});
$("#add-question").addEventListener("click", () => {
  editorQuestions.push({ frage: "", antwort: "", schwierigkeit: "einfach" });
  renderEditor();
  $("#add-question").scrollIntoView({ behavior: "smooth", block: "center" });
});
$("#download-json").addEventListener("click", () => {
  const filename = ($("#download-name").value.trim() || "fragen.json").replace(/[\\/:*?"<>|]/g, "_");
  const finalName = filename.toLowerCase().endsWith(".json") ? filename : `${filename}.json`;
  const blob = new Blob([JSON.stringify(editorQuestions, null, 2) + "\n"], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = finalName;
  link.click();
  URL.revokeObjectURL(link.href);
  $("#editor-message").textContent = `Heruntergeladen: ${finalName}. Die Datei wird nicht automatisch eingebunden.`;
});


$("#import-question-files")?.addEventListener("change", async event => {
  const files = [...event.target.files];
  const custom = readJSON(STORAGE.customFiles, {});
  let added = 0;
  for (const file of files) {
    try {
      const parsed = JSON.parse(await file.text());
      const parsedQuestions = Array.isArray(parsed) ? parsed : parsed.questions;
      if (!Array.isArray(parsedQuestions)) throw new Error("JSON muss ein Fragen-Array enthalten.");
      const key = file.name;
      if (custom[key] && !window.confirm(`«${key}» ist bereits importiert. Möchtest du sie ersetzen?`)) continue;
      custom[key] = { questions: parsedQuestions };
      added++;
    } catch (error) {
      $("#settings-message").textContent = `${file.name}: ${error.message}`;
    }
  }
  saveJSON(STORAGE.customFiles, custom);
  manifest = [
    ...Object.keys(window.STANDALONE_FILES || {}).map(file => ({ file, title: file })),
    ...Object.keys(custom).map(key => ({ file: `local:${key}`, title: key }))
  ];
  renderFileList();
  populateTemplateSelect();
  if (added) $("#settings-message").textContent = `${added} Fragensammlung(en) hinzugefügt.`;
  event.target.value = "";
});

loadManifest();
renderRoute();
