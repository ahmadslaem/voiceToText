import React, { useEffect, useRef, useState } from "react";

const SpeechRecognition =
  window.SpeechRecognition || window.webkitSpeechRecognition;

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

function App() {
  const [isRecording, setIsRecording] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [status, setStatus] = useState("اضغط على الزر وابدأ بالتحدث");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const streamRef = useRef(null);
  const recognitionRef = useRef(null);
  const recordingRef = useRef(false);
  const finalTranscriptRef = useRef("");

  const releaseMicrophone = () => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  };

  const stopRecording = () => {
    recordingRef.current = false;
    setIsRecording(false);
    setStatus("انتهى التسجيل");
    recognitionRef.current?.stop();
    recognitionRef.current = null;
    releaseMicrophone();
  };

  const startRecording = async () => {
    setError("");
    setCopied(false);

    if (!navigator.mediaDevices?.getUserMedia) {
      setError("المتصفح لا يدعم الوصول إلى الميكروفون. جرّب متصفحاً حديثاً.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      if (!SpeechRecognition) {
        releaseMicrophone();
        setError(
          "تم السماح بالميكروفون، لكن متصفحك لا يدعم تحويل الكلام إلى نص. جرّب Chrome أو Edge.",
        );
        return;
      }

      const recognition = new SpeechRecognition();
      recognition.lang = "ar-SA";
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;
      recognitionRef.current = recognition;
      recordingRef.current = true;

      recognition.onstart = () => {
        setIsRecording(true);
        setStatus("أستمع إليك الآن...");
      };

      recognition.onresult = (event) => {
        let interimTranscript = "";
        for (let index = event.resultIndex; index < event.results.length; index += 1) {
          const result = event.results[index];
          const spokenText = result[0].transcript;
          if (result.isFinal) {
            finalTranscriptRef.current += `${spokenText} `;
          } else {
            interimTranscript += spokenText;
          }
        }
        setTranscript(`${finalTranscriptRef.current}${interimTranscript}`.trimStart());
      };

      recognition.onerror = (event) => {
        if (event.error === "not-allowed" || event.error === "service-not-allowed") {
          setError("لم يُسمح باستخدام الميكروفون أو خدمة التعرّف على الكلام.");
          recordingRef.current = false;
          setIsRecording(false);
          releaseMicrophone();
          return;
        }
        if (event.error !== "no-speech" && event.error !== "aborted") {
          setError("حدث خطأ أثناء التعرّف على الكلام. حاول بدء التسجيل من جديد.");
        }
      };

      recognition.onend = () => {
        if (recordingRef.current && recognitionRef.current === recognition) {
          try {
            recognition.start();
          } catch {
            recordingRef.current = false;
            setIsRecording(false);
            setStatus("انتهى التسجيل");
            releaseMicrophone();
          }
        } else if (recognitionRef.current === recognition) {
          recognitionRef.current = null;
        }
      };

      recognition.start();
    } catch (permissionError) {
      releaseMicrophone();
      if (permissionError.name === "NotAllowedError" || permissionError.name === "SecurityError") {
        setError("لم تسمح بالوصول إلى الميكروفون. يمكنك السماح به من إعدادات الموقع.");
      } else {
        setError("تعذّر تشغيل الميكروفون. تأكد من توصيله ثم حاول مرة أخرى.");
      }
    }
  };

  const clearTranscript = () => {
    finalTranscriptRef.current = "";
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
      recognitionRef.current?.stop();
      releaseMicrophone();
    },
    [],
  );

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
          يعمل مباشرة من متصفحك
        </span>
      </header>

      <section className="hero" aria-labelledby="page-title">
        <div className="eyebrow">
          <span className="eyebrow-line" />
          تحويل الكلام إلى نص
        </div>
        <h1 id="page-title">
          كلامك، <span>مكتوب فوراً.</span>
        </h1>
        <p className="hero-copy">
          ابدأ بالتحدث وشاهد كلماتك تظهر على الشاشة مباشرة.
          <br />
          لا حاجة إلى رفع ملفات أو إنشاء حساب.
        </p>

        <div className="recording-panel">
          <div className="recording-topline">
            <div className="live-status">
              <span className={isRecording ? "status-light active" : "status-light"} />
              <span>{status}</span>
            </div>
            <span className="language-label">العربية</span>
          </div>

          <div className="mic-stage">
            <div className={isRecording ? "mic-halo is-active" : "mic-halo"}>
              <div className="mic-circle">
                <MicrophoneIcon active={isRecording} />
              </div>
            </div>
            <span className="mic-caption">
              {isRecording ? "الميكروفون يعمل" : "الميكروفون متوقف"}
            </span>
          </div>

          <button
            className={isRecording ? "record-button stop-button" : "record-button"}
            onClick={isRecording ? stopRecording : startRecording}
            type="button"
          >
            {isRecording ? (
              <>
                <span className="stop-square" />
                إيقاف التسجيل
              </>
            ) : (
              <>
                <MicrophoneIcon />
                ابدأ التسجيل
              </>
            )}
          </button>
          <p className="permission-hint">
            سيطلب متصفحك إذناً قبل تشغيل الميكروفون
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
              <span className="transcript-kicker">النص المباشر</span>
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
                  ? "تحدث الآن، وسيظهر النص هنا..."
                  : "سيظهر النص الذي تتحدث به هنا بمجرد بدء التسجيل."}
              </span>
            )}
            {isRecording && transcript && <span className="typing-cursor" />}
          </div>
          <div className="transcript-footer">
            <span>{transcript ? `${transcript.trim().split(/\s+/).length} كلمة` : "جاهز للتسجيل"}</span>
            <span>التعرّف على الكلام بواسطة المتصفح</span>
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
          لا يحفظ الموقع تسجيلك — يعتمد التعرّف على خدمة المتصفح
        </p>
      </section>
    </main>
  );
}

export default App;
