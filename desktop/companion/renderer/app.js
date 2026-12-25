const api = window.tejaura;
const pairSection = document.querySelector('#pair-section');
const pairForm = document.querySelector('#pair-form');
const pairStatus = document.querySelector('#pair-status');
const task = document.querySelector('#task');
const steps = document.querySelector('#steps');
const hotkey = document.querySelector('#hotkey');
const pending = document.querySelector('#pending');
const badgeMode = document.querySelector('#badge-mode');
const badgeVisible = document.querySelector('#badge-visible');
const badgeRecording = document.querySelector('#badge-recording');
const errorLine = document.querySelector('#error');
const transcript = document.querySelector('#transcript');
const wakeToggle = document.querySelector('#wake');

let current = { paired: false, session: null, hud: null };
let lastTranscript = '';
let mediaRecorder = null;
let mediaStream = null;
let wakeStream = null;
let wakeContext = null;
let wakeFrame = null;
let wakeRecording = false;

function showError(err) {
  errorLine.textContent = err instanceof Error ? err.message : String(err ?? '');
}

function render(status) {
  current = status;
  pairSection.hidden = Boolean(status.paired);
  pairStatus.textContent = status.paired
    ? `Paired as ${status.device_id}.`
    : 'Not paired.';
  const session = status.session;
  const hud = status.hud;
  if (!session || !hud) {
    badgeMode.textContent = 'no session';
    badgeMode.className = 'badge';
    badgeVisible.textContent = 'hidden';
    badgeVisible.className = 'badge';
    badgeRecording.textContent = 'not recording';
    badgeRecording.className = 'badge';
    task.textContent = 'Waiting for the owner to start a session.';
    steps.replaceChildren();
    pending.textContent = 'No pending approvals.';
    hotkey.textContent = 'Emergency stop: Ctrl+Shift+Escape';
    return;
  }
  badgeMode.textContent = hud.mode;
  badgeMode.className = 'badge on';
  badgeVisible.textContent = hud.visible ? 'visible' : 'hidden';
  badgeVisible.className = `badge ${hud.visible ? 'on' : ''}`;
  badgeRecording.textContent = hud.recording ? 'recording actions' : 'not recording';
  badgeRecording.className = `badge ${hud.recording ? 'rec' : ''}`;
  task.textContent = hud.current_task || 'No active task.';
  steps.replaceChildren(
    ...hud.steps.map((step) => {
      const item = document.createElement('li');
      item.textContent = step;
      return item;
    }),
  );
  pending.textContent =
    hud.pending_actions > 0
      ? `${hud.pending_actions} action(s) waiting for the owner in the dashboard.`
      : 'No pending approvals.';
  hotkey.textContent = `Emergency stop: ${hud.emergency_stop_hotkey}`;
}

pairForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  showError('');
  try {
    const result = await api.pair({
      code: document.querySelector('#pair-code').value,
      deviceName: document.querySelector('#pair-name').value,
    });
    pairStatus.textContent = `Paired as ${result.device_id}.`;
    render(await api.status());
  } catch (err) {
    showError(err);
  }
});

document.querySelector('#refresh').addEventListener('click', async () => {
  try {
    await api.refresh();
    render(await api.status());
  } catch (err) {
    showError(err);
  }
});

document.querySelector('#stop').addEventListener('click', async () => {
  try {
    await api.stop('Owner pressed the stop button in the companion HUD.');
    render(await api.status());
  } catch (err) {
    showError(err);
  }
});

function pickMimeType() {
  if (typeof MediaRecorder === 'undefined') return '';
  if (MediaRecorder.isTypeSupported('audio/webm;codecs=opus')) return 'audio/webm;codecs=opus';
  if (MediaRecorder.isTypeSupported('audio/webm')) return 'audio/webm';
  return '';
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the recorded audio.'));
    reader.onload = () => {
      const value = String(reader.result ?? '');
      resolve(value.slice(value.indexOf(',') + 1));
    };
    reader.readAsDataURL(blob);
  });
}

async function startRecording() {
  if (mediaRecorder) return;
  mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const mimeType = pickMimeType();
  mediaRecorder = new MediaRecorder(mediaStream, mimeType ? { mimeType } : undefined);
  const chunks = [];
  mediaRecorder.ondataavailable = (event) => {
    if (event.data.size > 0) chunks.push(event.data);
  };
  mediaRecorder.onstop = async () => {
    const recorder = mediaRecorder;
    mediaRecorder = null;
    mediaStream?.getTracks().forEach((track) => track.stop());
    mediaStream = null;
    if (!recorder) return;
    try {
      const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
      const data = await api.transcribe({
        audio_base64: await blobToBase64(blob),
        mime_type: recorder.mimeType || 'audio/webm',
      });
      lastTranscript = String(data.text ?? data.transcript ?? '').trim();
      transcript.textContent = lastTranscript || 'No speech was transcribed.';
    } catch (err) {
      showError(err);
    }
  };
  mediaRecorder.start();
}

function stopRecording() {
  if (mediaRecorder && mediaRecorder.state !== 'inactive') mediaRecorder.stop();
}

const talk = document.querySelector('#talk');
talk.addEventListener('mousedown', () => startRecording().catch(showError));
talk.addEventListener('mouseup', stopRecording);
talk.addEventListener('mouseleave', stopRecording);
talk.addEventListener('touchstart', (event) => {
  event.preventDefault();
  startRecording().catch(showError);
});
talk.addEventListener('touchend', (event) => {
  event.preventDefault();
  stopRecording();
});

document.querySelector('#speak').addEventListener('click', async () => {
  if (!lastTranscript) return;
  try {
    const data = await api.speak(lastTranscript);
    if (typeof data.audio_base64 === 'string') {
      const audio = new Audio(`data:${data.mime_type || 'audio/wav'};base64,${data.audio_base64}`);
      await audio.play();
    }
  } catch (err) {
    showError(err);
  }
});

async function stopWakeWord() {
  wakeRecording = false;
  if (wakeFrame) cancelAnimationFrame(wakeFrame);
  wakeFrame = null;
  wakeStream?.getTracks().forEach((track) => track.stop());
  wakeStream = null;
  if (wakeContext) await wakeContext.close().catch(() => undefined);
  wakeContext = null;
}

async function startWakeWord() {
  if (wakeStream) return;
  wakeStream = await navigator.mediaDevices.getUserMedia({ audio: true });
  wakeContext = new AudioContext();
  const source = wakeContext.createMediaStreamSource(wakeStream);
  const analyser = wakeContext.createAnalyser();
  analyser.fftSize = 512;
  source.connect(analyser);
  const samples = new Uint8Array(analyser.fftSize);
  let aboveSince = 0;
  const tick = () => {
    if (!wakeRecording) return;
    analyser.getByteTimeDomainData(samples);
    let energy = 0;
    for (const sample of samples) {
      const value = (sample - 128) / 128;
      energy += value * value;
    }
    const rms = Math.sqrt(energy / samples.length);
    const now = performance.now();
    if (rms > 0.04) {
      if (!aboveSince) aboveSince = now;
      if (now - aboveSince > 500) {
        aboveSince = 0;
        stopWakeWord().catch(() => undefined);
        wakeToggle.checked = false;
        startRecording().catch(showError);
        setTimeout(stopRecording, 3_500);
        return;
      }
    } else {
      aboveSince = 0;
    }
    wakeFrame = requestAnimationFrame(tick);
  };
  wakeRecording = true;
  wakeFrame = requestAnimationFrame(tick);
}

wakeToggle.addEventListener('change', async () => {
  if (wakeToggle.checked) {
    await startWakeWord().catch((err) => {
      wakeToggle.checked = false;
      showError(err);
    });
  } else {
    await stopWakeWord();
  }
});

api.onStatus(render);
api.status().then(render).catch(showError);
