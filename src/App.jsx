import React, { useEffect, useRef, useState } from "react";

const CHUNK_SECONDS = 5;
const OVERLAP_SECONDS = 0.6;
const TARGET_SAMPLE_RATE = 16000;

function MicrophoneIcon({ active = false }) {
  return (
    <svg
      aria-hidden="true"
      className={active ? "mic-icon mic-icon-active" : "mic-icon"}
      viewBox="0 0 24 24"
      fill="none"
    >
      <rect
        x="9"
        y="3"
        width="6"
        height="12"
        rx="3"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <path
        d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3m-4 0h8"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function resampleAudio(audio, inputRate) {
  const ratio = inputRate / TARGET_SAMPLE_RATE;
  const outputLength = Math.floor(audio.length / ratio);
  const output = new Float32Array(outputLength);

  for (let index = 0; index < outputLength; index += 1) {
    const position = index * ratio;
    const left = Math.floor(position);
    const fraction = position - left;
    const right = Math.min(left + 1, audio.length - 1);
    output[index] = audio[left] * (1 - fraction) + audio[right] * fraction;
  }

  return output;
}

function normalizeWord(word) {
  return word
    .replace(/[\u064B-\u065F\u0670]/g, "")
    .replace(/[.,!?،؛:؟"'()[\]{}]/g, "")
    .toLowerCase();
}

function appendTranscript(previous, next) {
  const previousWords = previous.trim().split(/\s+/).filter(Boolean);
  const nextWords = next.trim().split(/\s+/).filter(Boolean);
  const maxOverlap = Math.min(8, previousWords.length, nextWords.length);
  let overlap = 0;

  for (let size = maxOverlap; size > 0; size -= 1) {
    const left = previousWords.slice(-size).map(normalizeWord);
    const right = nextWords.slice(0, size).map(normalizeWord);
    if (left.every((word, index) => word && word === right[index])) {
      overlap = size;
      break;
    }
  }

  return [...previousWords, ...nextWords.slice(overlap)].join(" ");
}

function App() {
  const [isRecording, setIsRecording] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [status, setStatus] = useState("اضغط على الزر وابدأ بالتحدث");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const streamRef = useRef(null);
  const workerRef = useRef(null);
  const modelReadyRef = useRef(false);
  const audioContextRef = useRef(null);
  const sourceRef = useRef(null);
  const processorRef = useRef(null);
  const silentGainRef = useRef(null);
  const recordingRef = useRef(false);
  const sessionIdRef = useRef(0);
  const transcriptRef = useRef("");
  const sampleBufferRef = useRef([]);
  const bufferedSamplesRef = useRef(0);
  const overlapRef = useRef(new Float32Array(0));

  const closeAudioContext = () => {
    processorRef.current?.disconnect();
    sourceRef.current?.disconnect();
    silentGainRef.current?.disconnect();
    processorRef.current = null;
    sourceRef.current = null;
    silentGainRef.current = null;

    if (audioContextRef.current && audioContextRef.current.state !== "closed") {
      audioContextRef.current.close();
    }
    audioContextRef.current = null;
  };

  const releaseMicrophone = () => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  };

  const resetAudioBuffer = () => {
    sampleBufferRef.current = [];
    bufferedSamplesRef.current = 0;
    overlapRef.current = new Float32Array(0);
  };

  const sendAudio = (samples, sampleRate) => {
    if (!workerRef.current || samples.length === 0) return;
    const rms =
      Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length);
    if (rms < 0.005) return;

    const overlap = overlapRef.current;
    const combined = new Float32Array(overlap.length + samples.length);
    combined.set(overlap);
    combined.set(samples, overlap.length);
    overlapRef.current = samples.slice(
      Math.max(0, samples.length - Math.round(sampleRate * OVERLAP_SECONDS)),
    );

    const resampled = resampleAudio(combined, sampleRate);
    workerRef.current.postMessage({ type: "audio", samples: resampled }, [
      resampled.buffer,
    ]);
  };

  const handleAudioSamples = (input, sampleRate) => {
    if (!recordingRef.current) return;
    const copy = new Float32Array(input);
    sampleBufferRef.current.push(copy);
    bufferedSamplesRef.current += copy.length;

    const chunkSize = Math.round(sampleRate * CHUNK_SECONDS);
    while (bufferedSamplesRef.current >= chunkSize) {
      const chunk = new Float32Array(chunkSize);
      let written = 0;
      const remainder = [];
      let remainderLength = 0;

      for (const part of sampleBufferRef.current) {
        if (written < chunkSize) {
          const count = Math.min(part.length, chunkSize - written);
          chunk.set(part.subarray(0, count), written);
          written += count;
          if (count < part.length) {
            const rest = part.slice(count);
            remainder.push(rest);
            remainderLength += rest.length;
          }
        } else {
          remainder.push(part);
          remainderLength += part.length;
        }
      }

      sampleBufferRef.current = remainder;
      bufferedSamplesRef.current = remainderLength;
      sendAudio(chunk, sampleRate);
    }
  };

  const startAudioCapture = async (sessionId) => {
    if (sessionIdRef.current !== sessionId || !streamRef.current) return;

    const audioContext = audioContextRef.current;
    if (!audioContext || audioContext.state === "closed") {
      setError("تعذّر تهيئة الصوت في هذا المتصفح. أعد المحاولة.");
      setIsLoading(false);
      releaseMicrophone();
      return;
    }

    try {
      if (audioContext.state === "suspended") {
        await audioContext.resume();
      }

      const source = audioContext.createMediaStreamSource(streamRef.current);
      let processor;

      if (audioContext.audioWorklet && window.AudioWorkletNode) {
        try {
          await audioContext.audioWorklet.addModule(
            new URL("./audio-capture.worklet.js", import.meta.url),
          );
          if (sessionIdRef.current !== sessionId || !streamRef.current) return;
          processor = new AudioWorkletNode(audioContext, "voice-capture-processor");
          processor.port.onmessage = (event) =>
            handleAudioSamples(event.data, audioContext.sampleRate);
        } catch {
          if (sessionIdRef.current !== sessionId || !streamRef.current) return;
          processor = audioContext.createScriptProcessor(4096, 1, 1);
          processor.onaudioprocess = (event) =>
            handleAudioSamples(
              event.inputBuffer.getChannelData(0),
              audioContext.sampleRate,
            );
        }
      } else {
        processor = audioContext.createScriptProcessor(4096, 1, 1);
        processor.onaudioprocess = (event) =>
          handleAudioSamples(
            event.inputBuffer.getChannelData(0),
            audioContext.sampleRate,
          );
      }

      if (sessionIdRef.current !== sessionId || !streamRef.current) {
        source.disconnect();
        processor.disconnect();
        return;
      }

      const silentGain = audioContext.createGain();
      silentGain.gain.value = 0;
      source.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(audioContext.destination);
      sourceRef.current = source;
      processorRef.current = processor;
      silentGainRef.current = silentGain;
      recordingRef.current = true;
      setIsLoading(false);
      setIsRecording(true);
      setStatus("أستمع إليك — تتم معالجة الصوت على دفعات");
    } catch (audioError) {
      setError(
        audioError instanceof Error
          ? `تعذّر بدء التقاط الصوت: ${audioError.message}`
          : "تعذّر بدء التقاط الصوت.",
      );
      setIsLoading(false);
      setStatus("تعذّر بدء التسجيل");
      releaseMicrophone();
      closeAudioContext();
    }
  };

  const handleWorkerMessage = (event) => {
    const message = event.data;

    if (message.type === "progress") {
      const progress = message.progress;
      if (typeof progress?.progress === "number") {
        setStatus(`تحميل نموذج التعرّف ${Math.round(progress.progress)}٪`);
      } else {
        setStatus("يتم تحميل نموذج التعرّف — قد يستغرق ذلك وقتاً أول مرة");
      }
      return;
    }

    if (message.type === "ready") {
      modelReadyRef.current = true;
      const sessionId = sessionIdRef.current;
      startAudioCapture(sessionId);
      return;
    }

    if (message.type === "transcript") {
      transcriptRef.current = appendTranscript(transcriptRef.current, message.text);
      setTranscript(transcriptRef.current);
      return;
    }

    if (message.type === "error") {
      setError(`تعذّر التعرّف على الكلام: ${message.message}`);
      if (!modelReadyRef.current) {
        setIsLoading(false);
        setStatus("تعذّر تحميل نموذج الصوت");
        releaseMicrophone();
        closeAudioContext();
      }
    }
  };

  const startRecording = async () => {
    setError("");
    setCopied(false);
    const sessionId = sessionIdRef.current + 1;
    sessionIdRef.current = sessionId;
    setIsLoading(true);
    setStatus("بانتظار إذن الميكروفون...");

    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass || !navigator.mediaDevices?.getUserMedia) {
      setError("المتصفح لا يدعم التقاط الصوت المطلوب. جرّب متصفحاً حديثاً.");
      setIsLoading(false);
      return;
    }

    try {
      const audioContext = new AudioContextClass();
      audioContextRef.current = audioContext;
      await audioContext.resume();

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (sessionIdRef.current !== sessionId) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      resetAudioBuffer();

      if (modelReadyRef.current) {
        startAudioCapture(sessionId);
        return;
      }

      setStatus("يتم تجهيز نموذج تحويل الصوت محلياً...");
      if (!workerRef.current) {
        const worker = new Worker(
          new URL("./transcription.worker.js", import.meta.url),
          { type: "module" },
        );
        worker.onmessage = handleWorkerMessage;
        worker.onerror = () => {
          setError("تعذّر تشغيل نموذج الصوت في هذا المتصفح.");
          setIsLoading(false);
          releaseMicrophone();
          closeAudioContext();
        };
        workerRef.current = worker;
        worker.postMessage({ type: "load" });
      }
    } catch (permissionError) {
      closeAudioContext();
      releaseMicrophone();
      setIsLoading(false);
      if (
        permissionError.name === "NotAllowedError" ||
        permissionError.name === "SecurityError"
      ) {
        setError("لم تسمح بالوصول إلى الميكروفون. يمكنك السماح به من إعدادات الموقع.");
      } else {
        setError("تعذّر تشغيل الميكروفون أو نموذج الصوت. حاول مرة أخرى.");
      }
    }
  };

  const stopRecording = () => {
    sessionIdRef.current += 1;
    if (recordingRef.current && audioContextRef.current) {
      const remaining = bufferedSamplesRef.current;
      if (remaining > audioContextRef.current.sampleRate * 0.5) {
        const tail = new Float32Array(remaining);
        let offset = 0;
        for (const part of sampleBufferRef.current) {
          tail.set(part, offset);
          offset += part.length;
        }
        sendAudio(tail, audioContextRef.current.sampleRate);
      }
    }

    recordingRef.current = false;
    setIsLoading(false);
    setIsRecording(false);
    setStatus("انتهى التسجيل");
    resetAudioBuffer();
    releaseMicrophone();
    closeAudioContext();
  };

  const clearTranscript = () => {
    transcriptRef.current = "";
    setTranscript("");
    setCopied(false);
  };

  const copyTranscript = async () => {
    try {
      await navigator.clipboard.writeText(transcript);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError("تعذّر نسخ النص. تحقق من صلاحية الحافظة في المتصفح.");
    }
  };

  useEffect(
    () => () => {
      recordingRef.current = false;
      releaseMicrophone();
      closeAudioContext();
      workerRef.current?.terminate();
    },
    [],
  );

  const microphoneOn =
    isRecording || (isLoading && Boolean(streamRef.current));

  return (
    <main className="page-shell">
      <header className="topbar">
        <a className="brand" href="#" aria-label="صوتك - الصفحة الرئيسية">
          <span className="brand-mark">
            <MicrophoneIcon />
          </span>
          <span>صوتك</span>
        </a>
        <span className="privacy-note">
          <span className="privacy-dot" />
          يعالج الصوت على جهازك
        </span>
      </header>

      <section className="hero" aria-labelledby="page-title">
        <div className="eyebrow">
          <span className="eyebrow-line" />
          تحويل الكلام إلى نص
        </div>
        <h1 id="page-title">
          كلامك، <span>مكتوب أثناء حديثك.</span>
        </h1>
        <p className="hero-copy">
          تحدث بالعربية وسيحوّل الموقع صوتك إلى نص على جهازك.
          <br />
          يتم تنزيل نموذج التعرف عند أول استخدام.
        </p>

        <div className="recording-panel">
          <div className="recording-topline">
            <div className="live-status">
              <span className={microphoneOn ? "status-light active" : "status-light"} />
              <span>{status}</span>
            </div>
            <span className="language-label">العربية</span>
          </div>

          <div className="mic-stage">
            <div className={microphoneOn ? "mic-halo is-active" : "mic-halo"}>
              <div className="mic-circle">
                <MicrophoneIcon active={isRecording} />
              </div>
            </div>
            <span className="mic-caption">
              {microphoneOn ? "الميكروفون يعمل" : "الميكروفون متوقف"}
            </span>
          </div>

          <button
            className={isRecording ? "record-button stop-button" : "record-button"}
            onClick={isRecording || isLoading ? stopRecording : startRecording}
            type="button"
          >
            {isRecording || isLoading ? (
              <>
                <span className="stop-square" />
                {isLoading ? "إلغاء" : "إيقاف التسجيل"}
              </>
            ) : (
              <>
                <MicrophoneIcon />
                ابدأ التسجيل
              </>
            )}
          </button>
          <p className="permission-hint">
            سيطلب متصفحك إذناً للميكروفون — يُنزّل نموذجاً كبيراً عند أول استخدام
          </p>
        </div>

        {error && (
          <div className="error-message" role="alert">
            {error}
          </div>
        )}

        <section className="transcript-card" aria-labelledby="transcript-title">
          <div className="transcript-heading">
            <div>
              <span className="transcript-kicker">النص أثناء التسجيل</span>
              <h2 id="transcript-title">ما تقوله يظهر هنا</h2>
            </div>
            <div className="transcript-actions">
              <button
                className="icon-button"
                onClick={copyTranscript}
                disabled={!transcript}
                type="button"
                aria-label="نسخ النص"
                title="نسخ النص"
              >
                {copied ? (
                  <span className="copied-label">تم النسخ</span>
                ) : (
                  <svg aria-hidden="true" viewBox="0 0 24 24" fill="none">
                    <rect
                      x="8"
                      y="8"
                      width="12"
                      height="12"
                      rx="2"
                      stroke="currentColor"
                      strokeWidth="1.7"
                    />
                    <path
                      d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"
                      stroke="currentColor"
                      strokeWidth="1.7"
                    />
                  </svg>
                )}
              </button>
              <button
                className="clear-button"
                onClick={clearTranscript}
                disabled={!transcript}
                type="button"
              >
                مسح النص
              </button>
            </div>
          </div>
          <div className={transcript ? "transcript-body has-text" : "transcript-body"}>
            {transcript || (
              <span className="placeholder-text">
                {isRecording
                  ? "تحدث الآن، سيظهر التفريغ بعد معالجة كل مقطع..."
                  : "سيظهر النص الذي تتحدث به هنا بمجرد بدء التسجيل."}
              </span>
            )}
            {isRecording && transcript && <span className="typing-cursor" />}
          </div>
          <div className="transcript-footer">
            <span>
              {transcript
                ? `${transcript.trim().split(/\s+/).length} كلمة`
                : "جاهز للتسجيل"}
            </span>
            <span>المعالجة محلياً بواسطة نموذج مفتوح المصدر</span>
          </div>
        </section>

        <p className="privacy-footer">
          <svg aria-hidden="true" viewBox="0 0 20 20" fill="none">
            <path
              d="M10 2.5 4 5v4.4c0 3.8 2.6 6.5 6 8.1 3.4-1.6 6-4.3 6-8.1V5l-6-2.5Z"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinejoin="round"
            />
            <path
              d="m7.5 9.8 1.7 1.7 3.5-3.6"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          لا يُرفع الصوت إلى خادم الموقع — يلزم اتصال بالإنترنت لتنزيل النموذج أول مرة
        </p>
      </section>
    </main>
  );
}

export default App;
