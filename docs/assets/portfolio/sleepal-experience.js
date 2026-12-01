(() => {
  const t = window.portfolioText;
  const root = document.querySelector('.experience-layout');
  if (!root) return;
  const stages = JSON.parse(document.querySelector('#experience-data').textContent);
  const mediaRoot = '/assets/portfolio/projects/sleep-pod/experience/';
  const field = document.querySelector('#field-video'), screen = document.querySelector('#screen-video');
  const videos = [field, screen], playButton = document.querySelector('#play-experience');
  const buttons = [...document.querySelectorAll('[data-stage]')];
  const ruler = document.querySelector('.experience-stages'), track = document.querySelector('.stage-track');
  const playhead = document.querySelector('.timeline-playhead'), status = document.querySelector('#playback-status');
  const starts = []; let total = 0;
  stages.forEach(stage => { starts.push(total); total += stage.screenDuration; });
  const pixelsPerSecond = 24;
  const clamp = time => Math.max(0, Math.min(total, time));
  const locate = time => Math.max(0, starts.findLastIndex(start => start <= time));
  const setText = (id, value) => { document.getElementById(id).textContent = value; };
  let current = Number(root.dataset.initialStage), playing = false, pending = false, finished = false;
  let generation = 0, selection = 0, animation, ready = Promise.resolve(false), controller;
  let desiredTime = 0, scrubbing = false, drag = null, wheelTimer, resumeScrub = false, suppressClick = false;
  // Only the current pair is retained. Aborted selections cannot attach stale media.
  const assets = new Set();
  const retryButton = document.querySelector('#retry-experience');
  const muteButton = document.querySelector('#mute-experience');
  const fieldStatus = document.querySelector('#field-status');
  const stageSelect = document.querySelector('#experience-stage-select');
  let screenReady = false, fieldReady = false, screenFailed = false, fieldFailed = false;
  function updateRetry() { retryButton.hidden = !screenFailed && !fieldFailed; }
  function releaseMedia() {
    videos.forEach(video => { video.pause(); video.removeAttribute('src'); video.load(); });
    assets.forEach(url => URL.revokeObjectURL(url)); assets.clear();
  }
  function failScreen() {
    screenFailed = true; screenReady = false; pause(); updateRetry();
    status.textContent = t('屏幕视频加载失败，请重试或选择其他阶段。', 'Screen video could not load. Retry or choose another stage.');
  }
  function failField() {
    fieldFailed = true; fieldReady = false; field.pause(); updateRetry();
    fieldStatus.textContent = t('现场视频暂不可用，屏幕体验仍可播放。', 'On-site video unavailable. You can still play the screen experience.');
  }
  const lamp = document.querySelector('.product-light');
  const lightFrames = [...lamp.querySelectorAll('[data-light-level]')];
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let lightValue = null, lightTarget = 0, lightAnimation, lastLightFrame = 0;
  // All six renders share their canvas and alpha. Additive compositing of the
  // weighted frames avoids dark/doubled translucent edges at the crossfade.
  function paintLight(value) {
    const position = Math.max(0, Math.min(5, value / 20));
    const lower = Math.floor(position), mix = position - lower;
    lightFrames.forEach((image, i) => {
      image.style.opacity = i === lower ? 1 - mix : i === lower + 1 ? mix : 0;
    });
    lamp.dataset.brightness = value.toFixed(2);
    lamp.style.setProperty('--light-glow', String(position / 5));
  }
  function animateLight(now) {
    const dt = Math.min(64, lastLightFrame ? now - lastLightFrame : 16);
    lastLightFrame = now;
    lightValue += (lightTarget - lightValue) * (1 - Math.exp(-dt / 65));
    if (Math.abs(lightTarget - lightValue) < .03) lightValue = lightTarget;
    paintLight(lightValue);
    if (lightValue !== lightTarget) lightAnimation = requestAnimationFrame(animateLight);
    else { lightAnimation = null; lastLightFrame = 0; }
  }
  function updateLight(time) {
    const index = locate(time), local = time - starts[index];
    const keys = stages[index].lightKeyframes;
    let value = keys.at(-1)[1];
    for (let i = 1; i < keys.length; i++) {
      if (local > keys[i][0]) continue;
      const [t0, v0] = keys[i - 1], [t1, v1] = keys[i];
      const t = Math.max(0, Math.min(1, (local - t0) / (t1 - t0)));
      value = v0 + (v1 - v0) * t * t * (3 - 2 * t);
      break;
    }
    lightTarget = value; lamp.dataset.targetBrightness = value.toFixed(2);
    if (lightValue === null || reducedMotion.matches) {
      cancelAnimationFrame(lightAnimation); lightAnimation = null; lastLightFrame = 0;
      lightValue = value; paintLight(value);
    } else if (!lightAnimation && lightValue !== lightTarget) lightAnimation = requestAnimationFrame(animateLight);
  }
  // Decorative images never gate video playback.
  Promise.allSettled(lightFrames.map(image => image.decode())).then(() => updateLight(globalTime()));
  function waitFor(video, event, signal) {
    return new Promise(resolve => {
      const finish = value => { video.removeEventListener(event, success); video.removeEventListener('error', failure); signal.removeEventListener('abort', failure); resolve(value); };
      const success = () => finish(true), failure = () => finish(false);
      if (signal.aborted) return resolve(false);
      video.addEventListener(event, success, {once:true});
      video.addEventListener('error', failure, {once:true});
      signal.addEventListener('abort', failure, {once:true});
    });
  }
  async function loadClip(video, kind, stage, offset, signal) {
    const request = new AbortController();
    const cancel = () => request.abort();
    signal.addEventListener('abort', cancel, {once:true});
    const timeout = setTimeout(cancel, 20000);
    try {
      const revision = stage.mediaRevision || (kind === 'field' ? 'person-2' : 'audio-1');
      const response = await fetch(`${mediaRoot}${kind}-${stage.id}.mp4?v=${revision}`, {signal:request.signal});
      if (!response.ok) throw new Error(`Media ${response.status}`);
      const blob = await response.blob();
      if (signal.aborted || request.signal.aborted) return false;
      // Blobs keep seeking reliable on simple local servers without HTTP Range.
      const url = URL.createObjectURL(blob); assets.add(url);
      const loaded = waitFor(video, 'loadedmetadata', request.signal);
      video.src = url; video.load();
      if (!await loaded) return false;
      const time = Math.min(offset, Math.max(0, video.duration - .001));
      if (time > 0 && Math.abs(video.currentTime - time) > .01) {
        const sought = waitFor(video, 'seeked', request.signal);
        video.currentTime = time;
        if (!await sought) return false;
      }
      return !signal.aborted && !request.signal.aborted;
    } catch { return false; }
    finally { clearTimeout(timeout); signal.removeEventListener('abort', cancel); }
  }
  async function playField() {
    if (!fieldReady || !playing || screen.readyState < 3 || screen.seeking) return;
    if (screen.currentTime >= field.duration) { field.pause(); return; }
    if (Math.abs(field.currentTime - screen.currentTime) > .35) field.currentTime = screen.currentTime;
    const token = selection;
    try { await field.play(); }
    catch (error) { if (error.name !== 'AbortError' && token === selection && playing) failField(); }
    if (!playing) field.pause();
  }
  function highlight(index) {
    buttons.forEach((button, i) => {
      button.setAttribute('aria-current', i === index ? 'step' : 'false');
      button.classList.toggle('completed', i < index);
    });
  }
  function showTime(time) {
    playhead.setAttribute('aria-valuenow', time.toFixed(1));
    playhead.setAttribute('aria-valuetext', `${stages[locate(time)].label}, ${Math.floor(time)} ${t('秒', 'seconds')}`);
    updateLight(time);
    const formatTime = value => `${String(Math.floor(value/60)).padStart(2,'0')}:${String(Math.floor(value%60)).padStart(2,'0')}`;
    setText('experience-time', `${formatTime(time)} / ${formatTime(total)}`);
  }
  function globalTime() { return starts[current] + (desiredTime ?? Math.min(screen.currentTime, stages[current].screenDuration)); }
  function renderTimeline() {
    if (scrubbing) return;
    const time = clamp(globalTime()); ruler.scrollLeft = time * pixelsPerSecond; showTime(time);
  }
  function measureTimeline() {
    const anchor = playhead.offsetLeft;
    track.style.paddingLeft = `${anchor}px`;
    track.style.paddingRight = `${ruler.clientWidth - anchor}px`;
    buttons.forEach((button, i) => {
      button.style.flexBasis = `${stages[i].screenDuration * pixelsPerSecond}px`;
      button.style.setProperty('--tick-offset', `${-starts[i] * pixelsPerSecond}px`);
    });
    renderTimeline();
  }
  function setPlayState(state) {
    const label = {play:t('播放体验', 'Play experience'), pause:t('暂停体验', 'Pause experience'), replay:t('重新播放', 'Replay')}[state];
    setText('play-label', {play:t('播放', 'Play'), pause:t('暂停', 'Pause'), replay:t('重播', 'Replay')}[state]);
    playButton.dataset.state = state; playButton.setAttribute('aria-label',label); playButton.title = label;
  }
  function pause() {
    generation++; playing = false; pending = false; videos.forEach(video => video.pause());
    root.classList.remove('playing'); playButton.disabled = false;
    setPlayState(finished ? 'replay' : 'play'); cancelAnimationFrame(animation);
    if (screenFailed) { status.textContent = t('屏幕视频加载失败，请重试或选择其他阶段。', 'Screen video could not load. Retry or choose another stage.'); return; }
    status.textContent = finished ? t('体验结束 · 可选择阶段重看', 'Experience complete. Choose a stage to replay.') : t('从当前时刻开始', 'Start from this point');
  }
  function tick() { if (playing) { renderTimeline(); animation = requestAnimationFrame(tick); } }
  async function play() {
    if (pending) return;
    if (finished) selectStage(0);
    if (screenFailed) { selectStage(current, true, desiredTime ?? screen.currentTime); return; }
    const token = ++generation;
    pending = true; setPlayState('pause'); status.textContent = t('正在载入片段…', 'Loading clips…');
    try {
      const loaded = await ready;
      if (token !== generation) return;
      if (!loaded) { failScreen(); return; }
      await screen.play();
      if (token !== generation) return;
      pending = false; playing = true;
      root.classList.add('playing'); setPlayState('pause');
      status.textContent = t('本段结束后进入下一阶段', 'The next stage will play automatically.');
      void playField(); tick();
    } catch {
      if (token === generation) {
        pause(); status.textContent = t('视频未能播放，请按播放重试。', 'Video could not play. Press play to try again.');
      }
    }
  }
  function selectStage(index, resume = false, offset = 0) {
    clearTimeout(wheelTimer); scrubbing = false; drag = null; ruler.classList.remove('scrubbing');
    pause(); controller?.abort(); controller = new AbortController();
    const signal = controller.signal, token = ++selection;
    releaseMedia();
    current = index; stageSelect.value = String(index); finished = false; screenReady = false; fieldReady = false;
    screenFailed = false; fieldFailed = false; updateRetry(); setPlayState('play');
    const stage = stages[index]; desiredTime = Math.max(0, Math.min(offset, stage.screenDuration - .001));
    highlight(index); setText('stage-title',stage.title); setText('stage-description',stage.description);
    status.textContent = t('正在载入屏幕视频…', 'Loading screen video…');
    fieldStatus.textContent = t('正在载入现场视频…', 'Loading on-site video…');
    videos.forEach((video, i) => {
      const kind = i === 0 ? 'field' : 'screen';
      video.poster = `${mediaRoot}${kind}-${stage.id}.jpg?v=${stage.mediaRevision || 'person-2'}`;
      video.setAttribute('aria-label',`${i === 0 ? t('现场', 'On site') : t('屏幕', 'Screen')}：${stage.label}`);
    });
    const localTime = desiredTime;
    ready = loadClip(screen, 'screen', stage, localTime, signal).then(loaded => {
      if (signal.aborted || token !== selection) return false;
      screenReady = loaded;
      if (!loaded) { failScreen(); return false; }
      desiredTime = null; renderTimeline();
      if (!pending) status.textContent = t('从当前时刻开始', 'Start from this point');
      return true;
    });
    void loadClip(field, 'field', stage, localTime, signal).then(loaded => {
      if (signal.aborted || token !== selection) return;
      fieldReady = loaded;
      if (!loaded) { failField(); return; }
      fieldStatus.textContent = '';
      if (playing) void playField();
    });
    measureTimeline(); if (resume) void play();
  }
  function seekGlobal(time, resume) {
    time = Math.min(clamp(time), total - .001);
    const index = locate(time); selectStage(index,resume,time-starts[index]);
  }
  function beginScrub() {
    if (scrubbing) return;
    resumeScrub = playing || pending; pause(); scrubbing = true; ruler.classList.add('scrubbing');
  }
  function previewScrub(left) {
    ruler.scrollLeft = Math.max(0, Math.min(total*pixelsPerSecond,left));
    const time = clamp(ruler.scrollLeft/pixelsPerSecond); highlight(locate(time)); showTime(time);
  }
  function endScrub() {
    if (!scrubbing) return;
    clearTimeout(wheelTimer); const time = ruler.scrollLeft/pixelsPerSecond;
    scrubbing = false; ruler.classList.remove('scrubbing'); seekGlobal(time,resumeScrub);
  }
  ruler.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    clearTimeout(wheelTimer);
    drag = {id:event.pointerId,x:event.clientX,y:event.clientY,left:ruler.scrollLeft,moved:false};
  });
  ruler.addEventListener('pointermove', event => {
    if (!drag || drag.id !== event.pointerId) return;
    const dx = event.clientX-drag.x, dy = event.clientY-drag.y;
    if (!drag.moved && (Math.abs(dx)<4 || Math.abs(dx)<Math.abs(dy))) return;
    if (!drag.moved) { drag.moved = true; beginScrub(); ruler.setPointerCapture(event.pointerId); }
    event.preventDefault(); previewScrub(drag.left-dx);
  });
  function finishDrag(event) {
    if (!drag || drag.id !== event.pointerId) return;
    const moved = drag.moved; drag = null;
    if (moved) {
      suppressClick = true; setTimeout(() => { suppressClick = false; },0); endScrub();
      if (ruler.hasPointerCapture(event.pointerId)) ruler.releasePointerCapture(event.pointerId);
    } else if (scrubbing) endScrub();
  }
  ['pointerup','pointercancel','lostpointercapture'].forEach(event => ruler.addEventListener(event,finishDrag));
  window.addEventListener('pointerup',finishDrag);
  ruler.addEventListener('wheel', event => {
    if (event.ctrlKey || (!event.shiftKey && Math.abs(event.deltaY) >= Math.abs(event.deltaX))) return;
    const delta = event.shiftKey && !event.deltaX ? event.deltaY : event.deltaX;
    if (!delta || (delta < 0 && ruler.scrollLeft <= 0) || (delta > 0 && ruler.scrollLeft >= total*pixelsPerSecond)) return;
    event.preventDefault(); beginScrub();
    const factor = event.deltaMode===1 ? 16 : event.deltaMode===2 ? ruler.clientWidth : 1;
    previewScrub(ruler.scrollLeft+delta*factor);
    clearTimeout(wheelTimer); wheelTimer = setTimeout(endScrub,160);
  },{passive:false});
  buttons.forEach((button,i) => {
    button.addEventListener('click', event => {
      if (suppressClick) return;
      const resume = playing || pending || (scrubbing && resumeScrub);
      if (scrubbing) { clearTimeout(wheelTimer); scrubbing = false; ruler.classList.remove('scrubbing'); }
      const rect = button.getBoundingClientRect();
      const offset = event.detail && event.clientY>rect.bottom-24 ? Math.max(0,event.clientX-rect.left)/pixelsPerSecond : 0;
      selectStage(i,resume,offset);
    });
    button.addEventListener('keydown', event => {
      const index = {ArrowLeft:Math.max(0,i-1),ArrowRight:Math.min(stages.length-1,i+1),Home:0,End:stages.length-1}[event.key];
      if (index===undefined) return;
      event.preventDefault(); selectStage(index,playing || pending); buttons[index].focus({preventScroll:true});
    });
  });
  playhead.setAttribute('role','slider'); playhead.tabIndex = 0; playhead.removeAttribute('aria-hidden');
  playhead.setAttribute('aria-label',t('体验播放位置', 'Experience playback position')); playhead.setAttribute('aria-valuemin','0'); playhead.setAttribute('aria-valuemax',String(total));
  playhead.addEventListener('keydown', event => {
    const delta = event.shiftKey ? 5 : 1;
    const time = {ArrowLeft:globalTime()-delta,ArrowRight:globalTime()+delta,Home:0,End:total}[event.key];
    if (time===undefined) return;
    event.preventDefault(); seekGlobal(time,playing || pending);
  });
  ['timeupdate','seeked'].forEach(event => screen.addEventListener(event, () => { renderTimeline(); if (playing) void playField(); }));
  screen.addEventListener('waiting', () => {
    if (playing) { field.pause(); status.textContent = t('正在缓冲屏幕视频…', 'Buffering screen video…'); }
  });
  screen.addEventListener('playing', () => {
    if (playing) { status.textContent = t('本段结束后进入下一阶段', 'The next stage will play automatically.'); void playField(); }
  });
  screen.addEventListener('error', () => { if (screenReady && !controller?.signal.aborted) failScreen(); });
  field.addEventListener('error', () => { if (fieldReady && !controller?.signal.aborted) failField(); });
  muteButton.addEventListener('click', () => {
    screen.muted = !screen.muted;
    const label = screen.muted ? t('开启声音', 'Enable sound') : t('静音', 'Mute sound');
    muteButton.textContent = label; muteButton.setAttribute('aria-pressed', String(!screen.muted));
  });
  stageSelect.addEventListener('change', () => selectStage(Number(stageSelect.value), playing || pending));
  retryButton.addEventListener('click', () => {
    selectStage(current, playing || pending, desiredTime ?? screen.currentTime);
    playButton.focus({preventScroll:true});
  });
  new ResizeObserver(measureTimeline).observe(ruler);
  playButton.addEventListener('click', () => playing || pending ? pause() : void play());
  document.querySelector('#next-stage').addEventListener('click', () => selectStage((current+1)%stages.length,playing || pending));
  screen.addEventListener('ended', () => {
    if (!playing || scrubbing) return;
    if (current<stages.length-1) selectStage(current+1,true);
    else { finished = true; pause(); renderTimeline(); }
  });
  const viewer = document.querySelector('.experience-viewer'), expanded = viewer.querySelector('video');
  viewer.querySelector('button').addEventListener('click', () => viewer.close());
  let viewerController, viewerTrigger;
  viewer.addEventListener('close', () => {
    viewerController?.abort(); expanded.pause(); expanded.removeAttribute('src'); expanded.load();
    viewerTrigger?.focus({preventScroll:true});
  });
  document.querySelectorAll('[data-expand]').forEach(button => button.addEventListener('click', () => {
    const video = document.getElementById(button.dataset.expand);
    if (!fieldReady || !video.currentSrc) { fieldStatus.textContent = t('现场视频尚未就绪，请稍候或重试。', 'On-site video is not ready. Please wait or retry.'); return; }
    pause(); viewerTrigger = button; viewerController?.abort(); viewerController = new AbortController();
    const time = video.currentTime, signal = viewerController.signal;
    const loaded = waitFor(expanded, 'loadedmetadata', signal);
    expanded.muted = true; expanded.src = video.currentSrc; expanded.poster = video.poster; expanded.load();
    void loaded.then(ok => { if (ok && !signal.aborted && viewer.open) expanded.currentTime = Math.min(time, expanded.duration - .001); });
    setText('viewer-title',video.getAttribute('aria-label')); viewer.showModal();
  }));
  document.addEventListener('visibilitychange', () => { if (document.hidden) { resumeScrub = false; pause(); } });
  window.addEventListener('pagehide', () => {
    pause(); controller?.abort(); viewerController?.abort();
    if (viewer.open) viewer.close();
    releaseMedia(); cancelAnimationFrame(lightAnimation); clearTimeout(wheelTimer);
  });
  window.addEventListener('pageshow', event => { if (event.persisted) selectStage(current); });
  selectStage(current);
})();
