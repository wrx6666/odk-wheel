"use strict";

const { directions, cohorts, tasks, assignments, rewards } = window.ODK_CATALOG;
const main = document.querySelector("main");
const wheelRotor = document.querySelector("#wheel-rotor").innerHTML;
const storageKey = "odk-youth-demo-v1";
const demo = readState();
let state = demo.profiles[demo.current];
let shared = false;
let curatorKey = "";
let sharedRating = [];
let sharedReport = null;
let nextAfterProfile = "";
let navigation = 0;
let activeRoute = "";
let cameraStream;
let cameraFrame;
let directionObserver;

function readState() {
  const initial = { current: "school", profiles: { school: demoProfile("school") } };
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (saved?.profiles?.[saved.current] && Object.hasOwn(cohorts, saved.current)) return saved;
    if (saved && saved.submissions && Array.isArray(saved.redeemed)) {
      Object.assign(initial.profiles.school, { submissions: saved.submissions, redeemed: saved.redeemed });
    }
  } catch {
    // The current session works even when browser storage is unavailable.
  }
  return initial;
}

function demoProfile(cohort) {
  return { profile: { cohort, alias: "Участник" }, submissions: {}, redeemed: [], activity: {} };
}

function save() {
  try { localStorage.setItem(storageKey, JSON.stringify(demo)); }
  catch { /* Keep the changes in the current session. */ }
}

function totalPoints() {
  if (shared) return state.points;
  return 120 + Object.entries(state.submissions).reduce((total, [id, submission]) =>
    total + (submission.approved && Object.hasOwn(tasks, id) ? tasks[id].points : 0), 0);
}

function balance() {
  return totalPoints() - rewards.reduce((total, [id, , cost]) =>
    total + (state.redeemed.includes(id) ? cost : 0), 0);
}

function points(value) {
  const ending = { one: "балл", few: "балла", many: "баллов", other: "балла" };
  return value + " " + ending[new Intl.PluralRules("ru").select(value)];
}

function cohort() {
  return state.profile?.cohort || "school";
}

function assignedTask(direction) {
  return Object.hasOwn(assignments, direction) ? assignments[direction][cohort()] : null;
}

function escapeText(value) {
  return String(value).replace(/[&<>"']/g, char =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

async function api(url, data, key = "") {
  const options = { cache: "no-store", headers: {} };
  if (key) options.headers.Authorization = "Bearer " + key;
  if (data !== undefined) {
    options.method = "POST";
    options.headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(data);
  }
  const response = await fetch("/api/" + url, options);
  if (!response.headers.get("content-type")?.includes("application/json")) throw Error("Сервер программы недоступен.");
  const result = await response.json();
  if (!response.ok) throw Error(result.error || "Действие не выполнено.");
  return result;
}

function requireProfile(next) {
  if (!shared || state.profile) return true;
  nextAfterProfile = next;
  location.hash = "profile";
  return false;
}

function showError(error) {
  const message = document.createElement("p");
  message.className = "panel notice";
  message.setAttribute("role", "alert");
  message.textContent = error.message || "Действие не выполнено. Попробуй ещё раз.";
  main.querySelector(".notice")?.remove();
  main.prepend(message);
}

async function busy(button, action) {
  button.disabled = true;
  try { await action(); }
  catch (error) { showError(error); }
  finally { if (button.isConnected) button.disabled = false; }
}

function heading(kicker, title, lead = "", detail = "") {
  return `<header class="page-head"><div><p class="kicker">${kicker}</p><h1>${title}</h1>
    ${lead ? `<p class="lead">${lead}</p>` : ""}</div>${detail}</header>`;
}

function wheelPage() {
  const science = tasks[assignedTask("science")];
  const industry = tasks[assignedTask("industry")];
  const career = tasks[assignedTask("career")];
  const featuredDirections = {
    science: science.title,
    industry: industry.title,
    career: career.title,
  };
  const arrow = '<span class="icon-arrow" aria-hidden="true"></span>';
  const directionLink = ([id, title, tint]) => `<li>
    <a class="direction" href="#direction/${id}" style="--tint:${tint}">
      <span class="direction-icon"><img src="assets/${id}.svg" width="21" height="21" alt=""></span>
      <strong>${title}</strong>
      ${featuredDirections[id] ? `<span class="direction-detail">${featuredDirections[id]}</span>` : ""}
      <span class="direction-more">Смотреть направление ${arrow}</span>
    </a></li>`;

  return `<div class="hero-surface">
    <section class="hero" aria-labelledby="wheel-title">
      <div class="hero-copy">
        <p class="kicker">Молодёжная программа ОДК</p>
        <h1 id="wheel-title">Колесо<br>возможностей</h1>
        <p class="lead">Вращай колесо, пробуй себя в новых ролях и получай баллы за реальные дела.</p>
        <div class="actions">
          <a class="button button-outline" href="#wheel/directions">Выбрать направление</a>
        </div>
      </div>
      <div class="wheel-stage">
        <div class="wheel-graphic" role="group" aria-label="Колесо направлений">
          <img class="wheel-casing" src="assets/turbofan-casing.svg" width="520" height="520" alt="">
          ${wheelRotor}
          <div class="wheel-options">
            ${directions.map(([id, title, tint], index) => {
              const angle = index * 2 * Math.PI / directions.length;
              return `<button type="button" class="wheel-choice" aria-label="${title}" aria-pressed="false"
                data-index="${index}" style="left:${50 + 29 * Math.sin(angle)}%; top:${50 - 29 * Math.cos(angle)}%; --tint:${tint}">
                <img src="assets/${id}.svg" alt="">
              </button>`;
            }).join("")}
          </div>
          <div class="wheel-pointer"></div>
          <span class="wheel-label" id="wheel-label" aria-hidden="true" hidden></span>
        </div>
        <button class="wheel-spin" id="spin" type="button" aria-label="Крутить колесо">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M20 5v5h-5m5-.5a8 8 0 1 0 .1 5"/>
          </svg>
          Крутить
        </button>
        <div class="wheel-caption" aria-live="polite">
          <span id="wheel-hint" hidden></span>
          <a id="wheel-link" hidden></a>
        </div>
      </div>
    </section>
    <nav class="shortcut-strip" aria-label="Быстрые действия">
      <a href="#qr">Сканировать QR ${arrow}</a>
      <a href="#tasks">Мои задания ${arrow}</a>
      <a href="#rewards">Обменять баллы ${arrow}</a>
    </nav>
  </div>
  <section class="section projects" aria-labelledby="projects-title">
    <div class="section-head">
      <h2 id="projects-title">Задания</h2>
      <a class="section-link" href="#tasks">Все задания ${arrow}</a>
    </div>
    <div class="project-grid">
      <article class="feature-photo" aria-labelledby="feature-title">
        <img src="assets/insulation-paper.jpg" width="1920" height="634" alt="Девушка в синей спецодежде работает с ротором турбины">
        <div class="feature-caption">
          <p class="kicker">Совместное задание <span>+100 баллов</span></p>
          <h3 id="feature-title">Мост поколений</h3>
          <p>Школьник и молодой специалист вместе составляют карту технической профессии.</p>
          <a class="feature-link" href="#task/career">${career.joint ? "Открыть задание" : "Задание для студента"} ${arrow}</a>
        </div>
      </article>
      <article class="project-small project-science">
        <p class="kicker">Наука · ${points(science.points)}</p>
        <h3>${science.title}</h3>
        <a class="round-link" href="#task/science" aria-label="Открыть задание «${science.title}»">${arrow}</a>
      </article>
      <article class="project-small project-industry">
        <p class="kicker">Производство · ${points(industry.points)}</p>
        <h3>${industry.title}</h3>
        <a class="round-link" href="#direction/industry" aria-label="Посмотреть задание «${industry.title}»">${arrow}</a>
      </article>
    </div>
  </section>
  <section class="section" aria-labelledby="directions-title">
    <div class="section-head"><div><h2 id="directions-title" tabindex="-1">10 направлений</h2>
      <p class="lead">Выбери то, что тебе интересно, или доверься колесу.</p></div>
      <div class="carousel-controls" aria-label="Листать направления">
        <button type="button" data-carousel-step="-1" aria-controls="direction-track" aria-label="Предыдущие направления"><span class="chevron" aria-hidden="true"></span></button>
        <button type="button" data-carousel-step="1" aria-controls="direction-track" aria-label="Следующие направления"><span class="chevron" aria-hidden="true"></span></button>
      </div>
    </div>
    <ul class="directions" id="direction-track" tabindex="0" aria-label="Все направления">${directions.map(directionLink).join("")}</ul>
  </section>
  <section class="section guide" aria-labelledby="steps-title"><h2 id="steps-title">Как это работает</h2>
    <ol class="steps"><li>Вращай колесо</li><li>Сканируй QR‑код</li><li>Сдай результат</li><li>Получи баллы</li></ol>
  </section>`;
}

function taskRow(id) {
  const task = tasks[id];
  const submission = state.submissions[id];
  const status = taskStatus(id);
  const [, , tint] = directions.find(([directionId]) => directionId === task.directionId);
  return `<article class="panel task-row task-card" data-task-status="${status}">
    <span class="inner-icon" style="--tile-color:${tint}"><img src="assets/${task.directionId}.svg" width="27" height="27" alt=""></span>
    <div><p class="kicker">${task.direction}</p><h3>${task.title}</h3>
      <p class="lead">${task.type}</p></div>
    <div class="task-card-actions">
      <div class="task-meta"><span class="points-pill">+${points(task.points)}</span><span class="status-pill" data-tone="${status}">${taskStatusLabels[status]}</span></div>
      <a class="button" href="#${submission ? "result" : "task"}/${id}">${submission ? "Открыть результат" : "Открыть задание"}</a>
    </div>
  </article>`;
}

const taskStatusLabels = { ready: "Доступно", review: "На проверке", done: "Подтверждено" };

function taskStatus(id) {
  const submission = state.submissions[id];
  if (!submission) return "ready";
  return submission.approved ? "done" : "review";
}

function pageMetric(value, label) {
  return `<div class="page-metric"><strong>${value}</strong><span>${label}</span></div>`;
}

function taskList() {
  const ids = directions.map(([id]) => assignedTask(id));
  const filters = [["all", "Все"], ["ready", "Доступные"], ["review", "На проверке"], ["done", "Подтверждённые"]];
  return heading("Личный кабинет", "Мои задания", "Открой задание, отправь результат и проверь его статус.") +
    `<div class="task-filters" role="group" aria-label="Статус заданий">
      ${filters.map(([id, label]) => `<button type="button" data-task-filter="${id}" aria-pressed="${id === "all"}">
        ${label} <span>${id === "all" ? ids.length : ids.filter(task => taskStatus(task) === id).length}</span></button>`).join("")}
    </div>
    <div class="task-list">${ids.map(taskRow).join("")}</div>
    <p class="panel empty-panel" id="task-filter-empty" role="status" hidden>Заданий с таким статусом пока нет.</p>`;
}

function directionPage(id) {
  const direction = directions.find(item => item[0] === id);
  if (!direction) return missing();
  return heading("Направление", direction[1], `Подборка для профиля «${cohorts[cohort()]}».`,
    `<span class="page-symbol" style="--tile-color:${direction[2]}"><img src="assets/${id}.svg" width="54" height="54" alt=""></span>`) +
    '<a class="back" href="#wheel/directions">← К направлениям</a>' +
    taskRow(assignedTask(id)) + `<p class="note"><a class="section-link" href="#qr/${id}">Открыть это направление по QR</a></p>`;
}

function taskPage(id) {
  const requested = Object.hasOwn(tasks, id) ? tasks[id] : null;
  if (!requested) return missing();
  id = assignedTask(requested.directionId);
  if (shared && !state.profile) {
    return heading("Задания", "Выбери категорию", "Так мы подберём задание для твоего профиля.") +
      `<a class="button" href="#profile/${id}">Создать профиль</a>`;
  }
  if (state.submissions[id]) return resultPage(id);
  const task = tasks[id];
  const details = id === "science"
    ? `<article class="panel"><h2 class="inner-heading">Что нужно сделать</h2><ol class="brief-steps">
      <li><div><strong>Изучи схему</strong><p>Посмотри учебную схему турбины.</p></div></li>
      <li><div><strong>Объясни принцип</strong><p>Опиши своими словами, почему вращаются лопатки.</p></div></li>
      <li><div><strong>Подготовь результат</strong><p>Приложи ссылку на рисунок или объяснение на 5–7 предложений.</p></div></li>
      </ol></article>`
    : task.joint ? `<div class="grid roles"><article class="panel"><h2 class="inner-heading">Школьнику</h2>
      <p>Подготовь три вопроса о профессии и запиши, какие навыки пригодятся для работы.</p></article>
      <article class="panel"><h2 class="inner-heading">Молодому специалисту</h2>
      <p>Расскажи о своей рабочей задаче и помоги составить карту профессии.</p></article></div>` :
      `<article class="panel"><h2 class="inner-heading">Что нужно сделать</h2><p>${task.brief}</p></article>`;
  return heading(`${task.direction} · ${task.type}`, task.title,
    task.joint ? "Школьник и молодой специалист вместе знакомятся с технической профессией." : "",
    pageMetric(`+${task.points}`, "баллов за задание")) +
    `<a class="back" href="#tasks">← К заданиям</a><div class="inner-columns"><div class="inner-stack">${details}
      <form class="panel" id="submission-form" data-id="${id}">
        <label class="field">Твой результат<textarea name="result" required maxlength="5000"
          placeholder="Добавь текст или ссылку на работу"></textarea></label>
        ${task.joint && shared ? `<label class="field">Код второго участника<input name="partner" required
          pattern="[A-Fa-f0-9]{12}" maxlength="12" autocomplete="off" aria-describedby="partner-note"></label>
          <p class="note" id="partner-note">Попроси партнёра скопировать код из своего профиля. После проверки баллы получат оба.</p>` : ""}
        <div class="form-actions"><button class="button" type="submit">Отправить куратору</button><span class="note" id="result-length">0 / 5000</span></div>
        ${shared ? "" : '<p class="note">Офлайн-демо. Результат сохраняется в этом браузере.</p>'}
      </form></div>
      <aside class="panel inner-aside">
        <h2 class="inner-heading">${task.joint ? "Общий результат" : "Формат работы"}</h2>
        <p>${task.joint ? "Одна страница с описанием профессии, навыками и советом для новичка." :
          "Можно прислать текст или ссылку на работу."}</p>
        <hr><p class="note">Баллы начисляются после подтверждения куратором.</p>
      </aside></div>`;
}

function resultPage(id) {
  const submission = state.submissions[id];
  if (!submission || !Object.hasOwn(tasks, id)) return missing();
  const task = tasks[id];
  return heading("Статус задания", submission.approved ? "Результат подтверждён" : "Результат на проверке",
    `Работа «${task.title}».`, pageMetric(`+${task.points}`, submission.approved ? "баллов начислено" : "баллов после проверки")) +
    `<div class="inner-columns"><section class="panel"><h2 class="inner-heading">Что с работой</h2>
      <ol class="result-timeline">
        <li data-stage="done"><strong>Результат отправлен</strong></li>
        <li data-stage="${submission.approved ? "done" : "current"}"${submission.approved ? "" : ' aria-current="step"'}><strong>${submission.approved ? "Куратор подтвердил работу" : "Куратор проверяет работу"}</strong></li>
        <li data-stage="${submission.approved ? "done" : "waiting"}"><strong>${submission.approved ? "Баллы начислены" : "Начисление баллов"}</strong>
          <p>${submission.approved ? "Работа учтена в балансе и рейтинге." : "После подтверждения они появятся в балансе и рейтинге."}</p></li>
      </ol>
      <a class="button" href="#tasks">К моим заданиям</a></section>
      <aside class="panel inner-aside"><h2 class="inner-heading">Твой ответ</h2><p class="submitted-text" data-result="${id}"></p></aside>
    </div>`;
}

function ratingPage() {
  const people = shared ? sharedRating : [
    { name: "Александр", score: 480 }, { name: "Мария", score: 420 },
    { name: "Дмитрий", score: 350 }, { name: "Вы", score: totalPoints(), you: true },
  ].sort((a, b) => b.score - a.score);
  const place = people.findIndex(person => person.you) + 1;
  return heading("Активность участников", "Рейтинг",
    "Место зависит от всех подтверждённых баллов. Обмен баллов на награды сохраняет место.",
    place ? pageMetric(`№ ${place}`, "твоё место") : "") +
    (!people.length ? '<p class="panel">В рейтинге пока нет участников.</p>' :
    `<div class="rank-table"><table class="table"><thead><tr><th scope="col">Место</th><th scope="col">Участник</th><th scope="col">Баллы</th></tr></thead>
      <tbody>${people.map(({ name, score, you }, index) => `<tr${you ? ' class="you"' : ""}>
        <td><span class="rank-token" data-position="${index + 1}">${String(index + 1).padStart(2, "0")}</span></td>
        <td><span class="rank-name">${escapeText(name)}${you && shared ? " · ты" : ""}</span><span class="rank-bar" aria-hidden="true"><span style="--fill:${score / Math.max(1, people[0].score) * 100}%"></span></span></td>
        <td>${score}</td></tr>`).join("")}</tbody>
      </table></div>`) + (shared ? "" : '<p class="note">Демонстрационные данные</p>');
}

function rewardsPage() {
  const available = balance();
  return heading("Баланс и поощрения", "Награды", "Обменивай накопленные баллы на купоны и фирменную продукцию.",
    pageMetric(available, "баллов доступно")) +
    `<div class="grid rewards">${rewards.map(([id, title, cost]) => {
      const redeemed = state.redeemed.includes(id);
      return `<article class="panel reward-card" data-reward="${id}">
        <div class="reward-art"><img class="reward-icon" src="assets/${id}.svg" alt="" width="52" height="52"></div>
        <h3>${title}</h3><p class="points-pill">${points(cost)}</p>
        <div class="reward-progress">
          ${redeemed ? '<span class="status-pill" data-tone="done">Получено</span>' :
            `<progress value="${Math.min(available, cost)}" max="${cost}" aria-label="Баллы для награды «${title}»"></progress>
              ${available >= cost ? `<button class="button" data-redeem="${id}">Обменять баллы</button>` :
                `<p class="note">Не хватает ${points(cost - available)}</p>`}`}
        </div></article>`;
    }).join("")}</div>
    <p class="note">${shared ? "Обмен фиксируется в системе. За выдачей награды обратись к организатору." : "Демонстрационный обмен"}</p>`;
}

function curatorPage() {
  if (shared && !sharedReport) {
    return heading("Кабинет куратора", "Активность участников") +
      `<form class="panel flow" id="curator-login">
        <label class="field">Ключ куратора<input type="password" name="key" maxlength="256" required></label>
        <button class="button" type="submit">Открыть кабинет</button></form>`;
  }
  const report = shared ? sharedReport : demoReport();
  return heading("Кабинет куратора", "Активность участников",
    shared ? "Данные всех участников программы за всё время." : "Офлайн-демо · активность в этом браузере.",
    pageMetric(report.queue.length, "работ к проверке")) +
    `<div class="stats">${[[report.total, "Профилей"], [report.active, "Активных участников"],
      [report.approved, "Подтверждённых работ"], [report.joint, "Совместных работ"]].map(([value, name]) =>
        `<div class="panel"><strong>${value}</strong>${name}</div>`).join("")}</div>
    <div class="grid curator-grid"><section class="panel"><h2 class="inner-heading">По возрастным категориям</h2>
      <ul class="metrics">${report.cohorts.map(({ label, count }) =>
        `<li><span>${label}</span><strong>${count}</strong><span class="rank-bar" aria-hidden="true">
          <span style="--fill:${count / Math.max(1, report.total) * 100}%"></span></span></li>`).join("")}</ul></section>
      <section class="panel"><h2 class="inner-heading">Работы на проверке</h2>
      ${report.queue.length ? report.queue.map(({ id, task, text, members }) => `<article class="review-card">
        <p class="kicker">${tasks[task].direction} · ${points(tasks[task].points)}</p>
        <h3>${tasks[task].title}</h3><p class="note">${escapeText(members)}</p>
        <p class="submitted-text">${escapeText(text)}</p>
        <button class="button" data-approve="${id}">Подтвердить результат</button></article>`).join("") :
        '<div class="empty-panel"><p>Нет новых работ на проверке.</p></div>'}</section></div>
    <section class="panel activity-report"><div class="form-actions"><h2 class="inner-heading">Активность по направлениям</h2>
        <button class="button" id="export-report" type="button">Скачать CSV</button></div>
      <div class="rank-table activity-table"><table class="table">
        <thead><tr><th scope="col">Направление</th><th scope="col">Вращения</th><th scope="col">Входы по коду</th><th scope="col">Работы</th><th scope="col">Проверены</th></tr></thead>
        <tbody>${report.directions.map(row => `<tr><th scope="row">${row.title}</th><td>${row.spins}</td>
          <td>${row.scans}</td><td>${row.sent}</td><td>${row.approved}</td></tr>`).join("")}</tbody>
      </table></div></section>`;
}

function demoReport() {
  const profiles = Object.values(demo.profiles);
  const works = profiles.flatMap(profile => Object.entries(profile.submissions).filter(([id]) => Object.hasOwn(tasks, id))
    .map(([task, result]) => ({ id: profile.profile.cohort + ":" + task, task, members: cohorts[profile.profile.cohort], ...result })));
  return {
    total: profiles.length,
    active: profiles.filter(profile => Object.keys(profile.submissions).length || Object.keys(profile.activity).length).length,
    approved: works.filter(work => work.approved).length,
    joint: works.filter(work => tasks[work.task].joint).length,
    queue: works.filter(work => !work.approved),
    cohorts: Object.entries(cohorts).map(([id, label]) => ({ label, count: demo.profiles[id] ? 1 : 0 })),
    directions: directions.map(([id, title]) => {
      const directionWorks = works.filter(row => tasks[row.task].directionId === id);
      return { title, spins: profiles.reduce((sum, p) => sum + (p.activity[id]?.spin || 0), 0),
        scans: profiles.reduce((sum, p) => sum + (p.activity[id]?.scan || 0), 0),
        sent: directionWorks.length, approved: directionWorks.filter(work => work.approved).length };
    }),
  };
}

function exportReport() {
  const report = shared ? sharedReport : demoReport();
  const line = (values) => values.join(";");
  const csv = [
    line(["Направление", "Вращения", "Входы по коду", "Отправлено работ", "Подтверждено"]),
    ...report.directions.map(row => line([row.title, row.spins, row.scans, row.sent, row.approved])),
    "", line(["Возрастная категория", "Профили"]), ...report.cohorts.map(row => line([row.label, row.count])),
  ].join("\r\n");
  const url = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "odk-activity.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function profilePage(id) {
  const profile = state.profile;
  const task = Object.hasOwn(tasks, id) ? tasks[id] : null;
  if (shared && profile) {
    return heading("Личный кабинет", "Мой профиль", "Категория определяет, какие задания получает участник.") +
      `<div class="panel flow"><p><strong>${escapeText(profile.alias)}</strong> · ${cohorts[profile.cohort]}</p>
        <p>Код для совместного задания <code class="pair-code">${escapeText(profile.code)}</code></p>
        <a class="button" href="#tasks">К заданиям</a></div>`;
  }
  return heading("Личный кабинет", shared ? "Создать профиль" : "Мой профиль", shared ?
    "Укажи псевдоним и выбери свою категорию. Псевдоним будет виден в рейтинге." :
    "В офлайн-демо можно переключаться между категориями и сравнивать задания.") +
    `<form class="panel flow" id="profile-form"${task ? ` data-next-task="${id}"` : ""}>
      ${shared ? '<label class="field">Псевдоним<input name="alias" maxlength="35" minlength="2" required></label>' : ""}
      <label class="field">Возрастная категория<select name="cohort">
        ${Object.entries(cohorts).map(([key, label]) => `<option value="${key}"${key === cohort() ? " selected" : ""}>${label}</option>`).join("")}
      </select></label>
      <button class="button" type="submit">${shared ? "Создать профиль" : "Сохранить категорию"}</button>
    </form>`;
}

function qrPage(id) {
  const direction = directions.find(([key]) => key === id);
  return heading("Колесо возможностей", "Сканировать QR", "Наведи камеру на QR-код сектора физического колеса.") +
    `<a class="back" href="#wheel">← К колесу</a><div class="inner-columns scanner-layout">
      <section class="panel"><div class="scanner-view">
        <video class="camera" id="camera" playsinline muted hidden></video>
        <span class="scanner-reticle" aria-hidden="true"></span>
      </div>
        <div class="form-actions"><button class="button" id="start-camera" type="button">Включить камеру</button>
          <p class="note" id="camera-status" role="status">${direction ? "Выпало направление «" + direction[1] + "»." : "Задание подберётся по твоему профилю."}</p></div>
        <form id="qr-code-form" class="qr-code-form">
          <label class="field">Код сектора или ссылка из QR<input name="code" maxlength="500" required
            placeholder="${direction ? "ODK-" + direction[0].toUpperCase() : "Например, ODK-SCIENCE"}"></label>
          <button type="submit" class="button">Открыть задание</button>
        </form>
      </section>
      <aside class="panel inner-aside"><h2 class="inner-heading">Как сканировать</h2>
        <ol class="brief-steps compact"><li>Включи камеру.</li><li>Помести код целиком в рамку.</li><li>Открой выпавшее направление.</li></ol>
        <hr>${direction ? `<p><a class="section-link" href="#claim/${id}">Открыть выпавшее задание ↗</a></p>` : ""}
        <a class="section-link" href="#sectors">Коды всех секторов ↗</a>
      </aside></div>`;
}

function sectorPage() {
  return heading("Колесо возможностей", "Коды секторов", "Распечатай карточки для физического колеса или открой нужный сектор по коду.") +
    `<div class="grid sector-grid">${directions.map(([id, title]) => `<article class="panel">
      <img src="assets/qr-${id}.png" width="120" height="120" alt="QR-код направления «${title}»">
      <h3>${title}</h3><p><code>ODK-${id.toUpperCase()}</code></p>
      <a class="section-link" href="#claim/${id}">Открыть сектор ↗</a>
    </article>`).join("")}</div>`;
}

function aboutPage() {
  return heading("Социально-экономические аспекты персонала", "О проекте",
    "«Колесо возможностей» вовлекает школьников, студентов и молодых специалистов в социальную и производственную жизнь АО «ОДК».") +
    `<div class="grid">
      <article class="panel"><h2 class="inner-heading">Профориентация и наставничество</h2>
        <p>Участники пробуют себя в десяти направлениях. В «Мосте поколений» школьник и молодой специалист вместе составляют карту технической профессии.</p></article>
      <article class="panel"><h2 class="inner-heading">Мотивация и поощрения</h2>
        <p>Куратор подтверждает выполненные задания. Баллы сразу учитываются в рейтинге и доступны для обмена на награды.</p></article>
      <article class="panel"><h2 class="inner-heading">Учёт участия</h2>
        <p>В серверном режиме система собирает данные о входах по коду, сданных и проверенных работах. Куратор может сравнивать направления и выгружать отчёт.</p></article>
      <article class="panel"><h2 class="inner-heading">Ожидаемый эффект</h2>
        <p>Рост интереса молодёжи к предприятию, развитие наставничества и упрощение отчётности. Эффект можно оценить по итогам пилота.</p></article>
    </div>`;
}

function directionFromCode(value) {
  const input = value.trim();
  const match = input.match(/^ODK-([a-z]+)$/i) || input.match(/(?:^|#)(?:claim|task|direction)\/([a-z]+)$/i);
  const id = match?.[1].toLowerCase();
  return id && Object.hasOwn(assignments, id) ? id : null;
}

async function recordActivity(direction, action) {
  if (shared) await api("activity", { direction, action });
  else {
    const activity = state.activity[direction] ??= {};
    activity[action] = (activity[action] || 0) + 1;
    save();
  }
}

async function claim(direction) {
  const task = assignedTask(direction);
  if (!task) throw Error("Код не связан с сектором программы. Проверь его и попробуй снова.");
  if (!requireProfile("claim/" + direction)) return;
  await recordActivity(direction, "scan");
  location.replace("#task/" + task);
}

function missing() {
  return heading("Колесо возможностей", "Страница не найдена") + '<a class="button" href="#wheel">К колесу</a>';
}

function stopCamera() {
  cancelAnimationFrame(cameraFrame);
  cameraStream?.getTracks().forEach(track => track.stop());
  cameraStream = undefined;
}

async function scan(button) {
  const status = document.querySelector("#camera-status");
  if (!window.BarcodeDetector || !navigator.mediaDevices?.getUserMedia) {
    status.textContent = "Сканирование недоступно в этом браузере. Введи код сектора вручную.";
    return;
  }
  button.disabled = true;
  let stream;
  try {
    const detector = new BarcodeDetector({ formats: ["qr_code"] });
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
    if (!button.isConnected) { stream.getTracks().forEach(track => track.stop()); return; }
    cameraStream = stream;
    const video = document.querySelector("#camera");
    video.srcObject = stream;
    video.hidden = false;
    await video.play();
    status.textContent = "Помести QR-код в кадр.";
    const frame = async () => {
      if (cameraStream !== stream) return;
      try {
        const codes = await detector.detect(video);
        if (cameraStream !== stream) return;
        if (codes.length) {
          const direction = codes.map(code => directionFromCode(code.rawValue)).find(Boolean);
          if (direction) {
            stopCamera();
            video.hidden = true;
            await claim(direction);
            return;
          }
          status.textContent = "Этот QR-код не связан с направлением программы.";
        }
        cameraFrame = requestAnimationFrame(frame);
      } catch {
        if (!button.isConnected) return;
        stopCamera();
        video.hidden = true;
        button.disabled = false;
        status.textContent = "Сканирование прервалось. Попробуй ещё раз.";
      }
    };
    cameraFrame = requestAnimationFrame(frame);
  } catch {
    if (stream === cameraStream) stopCamera();
    if (!button.isConnected) return;
    document.querySelector("#camera").hidden = true;
    button.disabled = false;
    status.textContent = "Не удалось открыть камеру. Проверь доступ или введи код вручную.";
  }
}

function positionWheelLabel(label, choice) {
  const wheel = label.parentElement.getBoundingClientRect();
  const icon = choice.getBoundingClientRect();
  const centerX = icon.left - wheel.left + icon.width / 2;
  const below = icon.top + icon.height / 2 > wheel.top + wheel.height / 2;
  const left = Math.max(0, Math.min(centerX - label.offsetWidth / 2, wheel.width - label.offsetWidth));
  const top = below ? icon.bottom - wheel.top : icon.top - wheel.top - label.offsetHeight;
  label.style.left = `${left}px`;
  label.style.top = `${top}px`;
  label.style.setProperty("--wheel-label-anchor", `${centerX - left}px`);
  label.classList.toggle("is-below", below);
}

function showWheelLabel(choice) {
  if (choice.closest("[inert]")) return;
  const label = main.querySelector("#wheel-label");
  label.textContent = choice.getAttribute("aria-label");
  label.dataset.choice = choice.dataset.index;
  label.hidden = false;
  positionWheelLabel(label, choice);
}

function hideWheelLabel() {
  const label = main.querySelector("#wheel-label");
  if (label) label.hidden = true;
}

function selectDirection(index) {
  const [id, title] = directions[index];
  const options = main.querySelector(".wheel-options");
  options.classList.remove("has-result");
  main.querySelector(".wheel-blade.is-winner")?.classList.remove("is-winner");
  for (const choice of options.children) {
    choice.setAttribute("aria-pressed", String(Number(choice.dataset.index) === index));
  }
  const link = main.querySelector("#wheel-link");
  main.querySelector("#wheel-hint").hidden = true;
  link.href = "#direction/" + id;
  link.textContent = title + " →";
  link.hidden = false;
}

async function spin(button) {
  if (button.getAttribute("aria-disabled") === "true" || !requireProfile("wheel/play")) return;
  const index = Math.floor(Math.random() * directions.length);
  const [id, title, tint] = directions[index];
  const startingHash = location.hash;
  const disc = main.querySelector("#wheel-disc");
  const options = main.querySelector(".wheel-options");
  const hint = main.querySelector("#wheel-hint");
  const link = main.querySelector("#wheel-link");
  const choices = Array.from(options.children);
  const isCurrent = () => button.isConnected && location.hash === startingHash;

  hideWheelLabel();
  button.setAttribute("aria-disabled", "true");
  options.inert = true;
  options.classList.remove("has-result");
  disc.querySelector(".wheel-blade.is-winner")?.classList.remove("is-winner");
  link.hidden = true;
  hint.hidden = false;
  hint.classList.remove("wheel-result");
  hint.textContent = "Колесо вращается…";
  for (const choice of choices) choice.setAttribute("aria-pressed", "false");

  const startAngle = Number(options.dataset.angle || 0);
  const resultAngle = (360 - index * 360 / directions.length) % 360;
  const remainingAngle = (resultAngle - startAngle + 360) % 360;
  const endAngle = startAngle + 4 * 360 + remainingAngle;
  const rotate = angle => `rotate(${angle}deg)`;
  const keepUpright = angle => `translate(-50%, -50%) rotate(${-angle}deg)`;
  const layers = [
    [disc, rotate],
    [options, rotate],
    ...choices.map(choice => [choice, keepUpright]),
  ];
  const animations = matchMedia("(prefers-reduced-motion: reduce)").matches ? [] :
    layers.map(([element, transform]) => element.animate(
      [{ transform: transform(startAngle) }, { transform: transform(endAngle) }],
      { duration: 2800, easing: "cubic-bezier(0.77, 0, 0.175, 1)", fill: "forwards" },
    ));
  const cancel = () => animations.forEach(animation => animation.cancel());
  addEventListener("hashchange", cancel, { once: true });

  try {
    await Promise.all(animations.map(animation => animation.finished));
    if (!isCurrent()) return;
    for (const [element, transform] of layers) element.style.transform = transform(resultAngle);
    options.dataset.angle = String(resultAngle);
    cancel();
    disc.style.setProperty("--wheel-blade-tint", tint);
    disc.querySelectorAll(".wheel-blade")[index].classList.add("is-winner");
    choices[index].setAttribute("aria-pressed", "true");
    options.classList.add("has-result");
    hint.classList.add("wheel-result");
    hint.textContent = "Выпало направление «" + title + "»";
    await recordActivity(id, "spin");
    if (!isCurrent()) return;
    link.href = "#qr/" + id;
    link.textContent = "Перейти к заданию →";
    link.hidden = false;
    options.inert = false;
    button.removeAttribute("aria-disabled");
  } catch (error) {
    if (isCurrent()) { render(false); showError(error); }
  } finally {
    removeEventListener("hashchange", cancel);
    cancel();
  }
}

function render(focus = true) {
  stopCamera();
  directionObserver?.disconnect();
  const [route, id] = location.hash.slice(1).split("/");
  const nextRoute = route || "wheel";
  const previous = activeRoute;
  activeRoute = nextRoute;
  const pages = { wheel: wheelPage, tasks: taskList, rating: ratingPage, rewards: rewardsPage,
    task: taskPage, result: resultPage, direction: directionPage, qr: qrPage, curator: curatorPage,
    profile: profilePage, sectors: sectorPage, claim: id => qrPage(id), about: aboutPage };
  main.innerHTML = (Object.hasOwn(pages, nextRoute) ? pages[nextRoute] : missing)(id);
  main.classList.toggle("inner-view", nextRoute !== "wheel");
  for (const result of main.querySelectorAll("[data-result]")) {
    result.textContent = state.submissions[result.dataset.result].text;
  }
  for (const link of document.querySelectorAll(".nav a")) {
    const navRoute = ["task", "result"].includes(nextRoute) ? "tasks" : nextRoute;
    if (link.hash === "#" + navRoute) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  document.querySelector("#balance").textContent = points(balance());
  const profileLink = document.querySelector("#profile-link");
  const profileCategory = state.profile ? cohorts[cohort()] : "";
  document.querySelector("#profile-category").textContent = profileCategory || "Выбрать категорию";
  profileLink.setAttribute("aria-label", profileCategory ? "Профиль · " + profileCategory : "Профиль · выбрать категорию");
  if (nextRoute === "profile") profileLink.setAttribute("aria-current", "page");
  else profileLink.removeAttribute("aria-current");
  const title = main.querySelector("h1");
  document.title = title.innerText.replace(/\s+/g, " ") + " — ОДК / Молодёжь";
  if (nextRoute === "wheel") setupDirections();
  const wheelAnchors = { play: "spin", directions: "directions-title" };
  const anchor = nextRoute === "wheel" && Object.hasOwn(wheelAnchors, id) ? wheelAnchors[id] : null;
  if (anchor) {
    const target = document.getElementById(anchor);
    target.focus({ preventScroll: true });
    if (anchor === "spin") target.scrollIntoView({ block: "nearest" });
    else target.closest("section").scrollIntoView();
  } else if (focus) {
    if (previous !== nextRoute || id) window.scrollTo(0, 0);
    main.focus({ preventScroll: true });
  }
}

async function navigate(initial = false) {
  const version = ++navigation;
  const [route, id] = location.hash.slice(1).split("/");
  try {
    if (shared) {
      if (!initial) {
        const current = await api("me");
        if (version !== navigation) return;
        state = current;
      }
      if (route === "rating") {
        const rating = await api("rating");
        if (version !== navigation) return;
        sharedRating = rating;
      }
      if (route === "curator" && curatorKey) {
        const report = await api("curator", undefined, curatorKey);
        if (version !== navigation) return;
        sharedReport = report;
      }
    }
    render(!initial);
    if (route === "claim") await claim(id);
  } catch (error) {
    if (version !== navigation) return;
    if (route === "curator" && shared) {
      sharedReport = null;
      curatorKey = "";
    }
    render(!initial);
    showError(error);
  }
}

function setupDirections() {
  const track = main.querySelector("#direction-track");
  const wheel = main.querySelector(".wheel-graphic");
  const label = wheel.querySelector("#wheel-label");
  const choices = wheel.querySelectorAll(".wheel-choice");
  const [previous, next] = main.querySelectorAll("[data-carousel-step]");
  const update = () => {
    previous.disabled = track.scrollLeft < 2;
    next.disabled = track.scrollLeft + track.clientWidth >= track.scrollWidth - 2;
  };
  track.addEventListener("scroll", update, { passive: true });
  directionObserver = new ResizeObserver(() => {
    update();
    if (!label.hidden) positionWheelLabel(label, choices[Number(label.dataset.choice)]);
  });
  directionObserver.observe(track);
  directionObserver.observe(wheel);
  update();
}

main.addEventListener("pointerover", event => {
  const choice = event.target.closest(".wheel-choice");
  if (choice && event.pointerType !== "touch") showWheelLabel(choice);
});

main.addEventListener("pointerout", event => {
  if (event.pointerType === "touch" || !event.target.closest(".wheel-choice, .wheel-label")) return;
  if (!(event.relatedTarget instanceof Element) || !event.relatedTarget.closest(".wheel-choice, .wheel-label")) {
    hideWheelLabel();
  }
});

main.addEventListener("focusin", event => {
  if (event.target.matches(".wheel-choice:focus-visible")) showWheelLabel(event.target);
});

main.addEventListener("focusout", event => {
  if (event.target.matches(".wheel-choice")) hideWheelLabel();
});

document.addEventListener("pointerdown", event => {
  if (!event.target.closest(".wheel-choice, .wheel-label")) hideWheelLabel();
});

document.addEventListener("keydown", event => {
  if (event.key === "Escape") hideWheelLabel();
});

main.addEventListener("click", event => {
  const button = event.target.closest("button");
  if (!button) return;
  if (button.matches(".wheel-choice")) {
    selectDirection(Number(button.dataset.index));
    showWheelLabel(button);
  }
  if (button.id === "spin") spin(button);
  if (button.id === "start-camera") scan(button);
  if (button.id === "export-report") exportReport();
  if (button.dataset.taskFilter) {
    const filter = button.dataset.taskFilter;
    for (const option of main.querySelectorAll("[data-task-filter]")) {
      option.setAttribute("aria-pressed", String(option === button));
    }
    let visible = 0;
    for (const row of main.querySelectorAll("[data-task-status]")) {
      row.hidden = filter !== "all" && row.dataset.taskStatus !== filter;
      if (!row.hidden) visible += 1;
    }
    main.querySelector("#task-filter-empty").hidden = visible !== 0;
  }
  if (button.dataset.carouselStep) {
    const track = main.querySelector("#direction-track");
    const [first, second] = track.children;
    track.scrollBy({
      left: Number(button.dataset.carouselStep) * (second.offsetLeft - first.offsetLeft),
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    });
  }
  const approve = button.dataset.approve;
  if (approve) {
    if (shared) busy(button, async () => {
      sharedReport = await api("approve", { id: Number(approve) }, curatorKey);
      if (activeRoute === "curator") render();
    });
    else {
      const [group, task] = approve.split(":");
      const submission = demo.profiles[group]?.submissions[task];
      if (submission) {
        submission.approved = true;
        save();
        render();
      }
    }
  }
  const reward = rewards.find(([id]) => id === button.dataset.redeem);
  if (reward && reward[2] <= balance() && !state.redeemed.includes(reward[0])) {
    if (shared) busy(button, async () => {
      state = await api("redeem", { reward: reward[0] });
      if (activeRoute === "rewards") render();
    });
    else {
      state.redeemed.push(reward[0]);
      save();
      render();
    }
  }
});

main.addEventListener("input", event => {
  if (!event.target.matches("#submission-form textarea")) return;
  const field = event.target;
  main.querySelector("#result-length").textContent = field.value.length + " / " + field.maxLength;
});

main.addEventListener("submit", event => {
  const form = event.target;
  if (!["submission-form", "profile-form", "curator-login", "qr-code-form"].includes(form.id)) return;
  event.preventDefault();
  const button = form.querySelector('button[type="submit"]');
  busy(button, async () => {
    if (form.id === "profile-form") {
      const group = form.elements.cohort.value;
      if (!Object.hasOwn(cohorts, group)) throw Error("Выбери возрастную категорию.");
      if (shared) state = await api("profile", { cohort: group, alias: form.elements.alias.value });
      else {
        demo.current = group;
        state = demo.profiles[group] ??= demoProfile(group);
        save();
      }
      const next = form.dataset.nextTask ? "task/" + form.dataset.nextTask : nextAfterProfile || "tasks";
      nextAfterProfile = "";
      location.hash = next;
      return;
    }
    if (form.id === "curator-login") {
      const key = form.elements.key.value;
      sharedReport = await api("curator", undefined, key);
      curatorKey = key;
      if (activeRoute === "curator") render();
      return;
    }
    if (form.id === "qr-code-form") {
      await claim(directionFromCode(form.elements.code.value));
      return;
    }
    const id = form.dataset.id;
    const field = form.elements.result;
    const result = field.value.trim();
    if (!result) { field.value = ""; field.reportValidity(); return; }
    if (shared) state = await api("submit", { task: id, text: result, partner: form.elements.partner?.value });
    else if (!state.submissions[id]) {
      state.submissions[id] = { text: result, approved: false };
      save();
    }
    location.hash = "result/" + id;
  });
});

document.querySelector(".skip").addEventListener("click", event => {
  event.preventDefault();
  main.focus();
});
addEventListener("hashchange", () => navigate());
addEventListener("pagehide", stopCamera);

async function start() {
  if (location.protocol !== "file:") {
    try { state = await api("me"); shared = true; }
    catch { /* A static host uses the same offline demo as a local file. */ }
  }
  await navigate(true);
}
start();
