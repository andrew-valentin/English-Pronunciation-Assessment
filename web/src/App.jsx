import { useEffect, useRef, useState } from "react";
import { errorTranslations, languageNames, localeCodes, translations } from "./i18n.js";

function getRememberedLanguage() {
  const language = localStorage.getItem("linguistify-primary-language");
  return Object.hasOwn(translations, language) ? language : "";
}

function Icon({ name, size = 20 }) {
  const paths = {
    sun: (
      <>
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42" />
      </>
    ),
    moon: <path d="M20.9 13A9 9 0 0 1 11 3.1 9 9 0 1 0 20.9 13Z" />,
    sound: (
      <>
        <path d="M11 5 6 9H3v6h3l5 4V5Z" />
        <path d="M15.5 8.5a5 5 0 0 1 0 7" />
        <path d="M19 5a10 10 0 0 1 0 14" />
      </>
    ),
    mic: (
      <>
        <rect x="9" y="2" width="6" height="12" rx="3" />
        <path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-4 0h8" />
      </>
    ),
    refresh: (
      <>
        <path d="M20 7v5h-5M4 17v-5h5" />
        <path d="M5.6 9a7 7 0 0 1 11.6-2L20 12M4 12l2.8 5a7 7 0 0 0 11.6-2" />
      </>
    ),
    arrow: <path d="M5 12h14m-7-7 7 7-7 7" />,
    check: <path d="m5 12 4 4L19 6" />,
    sparkle: (
      <>
        <path d="m12 3 1.9 5.8L20 11l-6.1 2.2L12 19l-2-5.8L4 11l6-2.2L12 3Z" />
        <path d="m19 14 .9 2.1L22 17l-2.1.9L19 20l-.9-2.1L16 17l2.1-.9L19 14Z" />
      </>
    ),
  };

  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {paths[name]}
    </svg>
  );
}

async function responseJson(response) {
  const resolvedResponse = await response;
  if (!resolvedResponse.headers.get("content-type")?.includes("application/json")) {
    throw new Error(
      resolvedResponse.ok
        ? "The server returned an unexpected response. Please try again."
        : "The service couldn't complete that request. Please try again.",
    );
  }
  const body = await resolvedResponse.json();
  if (!resolvedResponse.ok) {
    throw new Error(body.detail || "Something went wrong. Please try again.");
  }
  return body;
}

function localizedError(error, language) {
  const key = errorTranslations[error.message];
  return key ? translations[language]?.[key] || translations.English[key] : error.message;
}

async function convertToWav(recording) {
  const audioContext = new AudioContext();
  try {
    const source = await audioContext.decodeAudioData(await recording.arrayBuffer());
    const samples = new Float32Array(source.length);
    for (let channel = 0; channel < source.numberOfChannels; channel += 1) {
      const channelData = source.getChannelData(channel);
      for (let sample = 0; sample < source.length; sample += 1) {
        samples[sample] += channelData[sample] / source.numberOfChannels;
      }
    }

    const wav = new ArrayBuffer(44 + samples.length * 2);
    const view = new DataView(wav);
    const writeText = (offset, text) => {
      for (let index = 0; index < text.length; index += 1) {
        view.setUint8(offset + index, text.charCodeAt(index));
      }
    };

    writeText(0, "RIFF");
    view.setUint32(4, 36 + samples.length * 2, true);
    writeText(8, "WAVE");
    writeText(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, source.sampleRate, true);
    view.setUint32(28, source.sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeText(36, "data");
    view.setUint32(40, samples.length * 2, true);

    for (let index = 0; index < samples.length; index += 1) {
      const sample = Math.max(-1, Math.min(1, samples[index]));
      view.setInt16(44 + index * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
    }
    return new Blob([wav], { type: "audio/wav" });
  } finally {
    await audioContext.close();
  }
}

function App() {
  const [theme, setTheme] = useState(() => {
    const savedTheme = localStorage.getItem("linguistify-theme");
    if (savedTheme === "light" || savedTheme === "dark") return savedTheme;
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  });
  const [primaryLanguage, setPrimaryLanguage] = useState(
    getRememberedLanguage,
  );
  const [setupLanguage, setSetupLanguage] = useState("");
  const [languages, setLanguages] = useState([]);
  const [practiceLanguage, setPracticeLanguage] = useState("English");
  const [feedbackLanguage, setFeedbackLanguage] = useState(
    () => getRememberedLanguage() || "English",
  );
  const [phrase, setPhrase] = useState("");
  const [recording, setRecording] = useState(false);
  const [converting, setConverting] = useState(false);
  const [working, setWorking] = useState(false);
  const [loadingPhrase, setLoadingPhrase] = useState(true);
  const [recordedAudio, setRecordedAudio] = useState(null);
  const [recordedUrl, setRecordedUrl] = useState("");
  const [referenceUrl, setReferenceUrl] = useState("");
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const recorderRef = useRef(null);
  const streamRef = useRef(null);
  const chunksRef = useRef([]);
  const t = (key) => translations[primaryLanguage]?.[key] || translations.English[key];
  const setupT = (key) => translations[setupLanguage]?.[key] || translations.English[key];

  function toggleTheme() {
    setTheme((currentTheme) => {
      const nextTheme = currentTheme === "dark" ? "light" : "dark";
      localStorage.setItem("linguistify-theme", nextTheme);
      return nextTheme;
    });
  }

  function changePrimaryLanguage(language) {
    localStorage.setItem("linguistify-primary-language", language);
    setPrimaryLanguage(language);
    setError("");
  }

  function completeSetup() {
    if (!setupLanguage) return;
    changePrimaryLanguage(setupLanguage);
    setFeedbackLanguage(setupLanguage);
  }

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
  }, [theme]);

  useEffect(() => {
    if (primaryLanguage) {
      document.documentElement.lang = localeCodes[primaryLanguage] || "en";
      document.title = `Linguistify — ${translations[primaryLanguage].speakingPractice}`;
    }
  }, [primaryLanguage]);

  useEffect(() => {
    responseJson(fetch("/api/languages"))
      .then(setLanguages)
      .catch((requestError) => setError(localizedError(requestError, primaryLanguage)));
  }, []);

  useEffect(() => {
    let active = true;
    setLoadingPhrase(true);
    setPhrase("");
    setResult(null);
    setRecordedAudio(null);
    setError("");
    if (recordedUrl) URL.revokeObjectURL(recordedUrl);
    if (referenceUrl) URL.revokeObjectURL(referenceUrl);
    setRecordedUrl("");
    setReferenceUrl("");

    responseJson(fetch(`/api/phrase?language=${encodeURIComponent(practiceLanguage)}`))
      .then((data) => {
        if (active) setPhrase(data.phrase);
      })
      .catch((requestError) => {
        if (active) setError(localizedError(requestError, primaryLanguage));
      })
      .finally(() => {
        if (active) setLoadingPhrase(false);
      });

    return () => {
      active = false;
    };
  }, [practiceLanguage]);

  useEffect(() => {
    if (!recording) return undefined;
    const timer = window.setInterval(() => setElapsed((seconds) => seconds + 1), 1000);
    return () => window.clearInterval(timer);
  }, [recording]);

  useEffect(
    () => () => {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      if (recordedUrl) URL.revokeObjectURL(recordedUrl);
      if (referenceUrl) URL.revokeObjectURL(referenceUrl);
    },
    [recordedUrl, referenceUrl],
  );

  async function loadAnotherPhrase() {
    setLoadingPhrase(true);
    setError("");
    setResult(null);
    setRecordedAudio(null);
    if (recordedUrl) URL.revokeObjectURL(recordedUrl);
    if (referenceUrl) URL.revokeObjectURL(referenceUrl);
    setRecordedUrl("");
    setReferenceUrl("");
    try {
      const data = await responseJson(
        fetch(`/api/phrase?language=${encodeURIComponent(practiceLanguage)}`),
      );
      setPhrase(data.phrase);
    } catch (requestError) {
      setError(localizedError(requestError, primaryLanguage));
    } finally {
      setLoadingPhrase(false);
    }
  }

  async function startRecording() {
    setError("");
    setResult(null);
    setRecordedAudio(null);
    setElapsed(0);
    if (recordedUrl) URL.revokeObjectURL(recordedUrl);
    setRecordedUrl("");

    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
        throw new Error(t("recordingUnsupported"));
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const preferredType = [
        "audio/webm;codecs=opus",
        "audio/webm",
        "audio/mp4",
      ].find((type) => MediaRecorder.isTypeSupported(type));
      const recorder = new MediaRecorder(stream, preferredType ? { mimeType: preferredType } : {});
      chunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunksRef.current.push(event.data);
      };
      recorder.onstop = async () => {
        setRecording(false);
        setConverting(true);
        stream.getTracks().forEach((track) => track.stop());
        try {
          const blob = new Blob(chunksRef.current, { type: recorder.mimeType });
          const wav = await convertToWav(blob);
          setRecordedAudio(wav);
          setRecordedUrl(URL.createObjectURL(wav));
        } catch {
          setError(t("recordingFailed"));
        } finally {
          setConverting(false);
        }
      };
      recorderRef.current = recorder;
      recorder.start();
      setRecording(true);
    } catch (recordingError) {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      setError(
        recordingError.name === "NotAllowedError"
          ? t("allowMicrophone")
          : recordingError.message === t("recordingUnsupported")
            ? t("recordingUnsupported")
            : t("microphoneUnavailable"),
      );
    }
  }

  function stopRecording() {
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
  }

  async function submitRecording() {
    if (!recordedAudio || !phrase) return;
    setWorking(true);
    setError("");
    setResult(null);
    if (referenceUrl) URL.revokeObjectURL(referenceUrl);
    setReferenceUrl("");
    const query = new URLSearchParams({
      phrase,
      language: practiceLanguage,
      feedback_language: feedbackLanguage,
    });
    try {
      const response = await fetch(`/api/assess?${query}`, {
        method: "POST",
        headers: { "Content-Type": "audio/wav" },
        body: recordedAudio,
      });
      setResult(await responseJson(response));
    } catch (requestError) {
      setError(localizedError(requestError, primaryLanguage));
    } finally {
      setWorking(false);
    }
  }

  async function playReference() {
    setWorking(true);
    setError("");
    try {
      const response = await fetch("/api/reference", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phrase, language: practiceLanguage }),
      });
      if (!response.ok) {
        const body = await response.json();
        throw new Error(body.detail || "Reference audio is unavailable. Please try again.");
      }
      if (referenceUrl) URL.revokeObjectURL(referenceUrl);
      const url = URL.createObjectURL(await response.blob());
      setReferenceUrl(url);
      const audio = new Audio(url);
      await audio.play();
    } catch (requestError) {
      setError(localizedError(requestError, primaryLanguage));
    } finally {
      setWorking(false);
    }
  }

  const formattedTime = `${String(Math.floor(elapsed / 60)).padStart(2, "0")}:${String(
    elapsed % 60,
  ).padStart(2, "0")}`;
  const score = Math.round(result?.score || 0);
  const headlineLines = t("headline").split("<br>");

  if (!primaryLanguage) {
    return (
      <main className="setup-screen" lang={localeCodes[setupLanguage] || "en"}>
        <button
          className="theme-toggle setup-theme-toggle"
          type="button"
          onClick={toggleTheme}
          aria-label={setupT(theme === "dark" ? "switchToLight" : "switchToDark")}
          title={setupT(theme === "dark" ? "switchToLight" : "switchToDark")}
        >
          <Icon name={theme === "dark" ? "sun" : "moon"} size={17} />
          <span>{setupT(theme === "dark" ? "lightMode" : "darkMode")}</span>
        </button>
        <div className="setup-brand">
          <span className="brand-mark"><Icon name="sound" size={22} /></span>
          <span>linguistify<span className="brand-period">.</span></span>
        </div>
        <section className="setup-card" aria-labelledby="setup-title">
          <span className="setup-eyebrow">{setupT("setupEyebrow")}</span>
          <h1 id="setup-title">{setupT("chooseTitle")}</h1>
          <p className="setup-description">{setupT("chooseDescription")}</p>
          <div className="language-options" role="group" aria-label={setupT("chooseLanguage")}>
            {Object.entries(languageNames).map(([language, nativeName]) => (
              <button
                className={`language-option${setupLanguage === language ? " selected" : ""}`}
                key={language}
                type="button"
                onClick={() => setSetupLanguage(language)}
                aria-pressed={setupLanguage === language}
              >
                <span>{nativeName}</span>
                <span className="language-option-english">{language}</span>
                {setupLanguage === language && <Icon name="check" size={16} />}
              </button>
            ))}
          </div>
          <button
            className="setup-continue"
            type="button"
            onClick={completeSetup}
            disabled={!setupLanguage}
          >
            {setupT("chooseContinue")} <Icon name="arrow" size={17} />
          </button>
        </section>
        <p className="setup-footer">{setupT("setupFooter")}</p>
      </main>
    );
  }

  return (
    <div className="app-shell" lang={localeCodes[primaryLanguage]}>
      <aside className="sidebar">
        <a className="brand" href="/" aria-label={t("brandHome")}>
          <span className="brand-mark"><Icon name="sound" size={22} /></span>
          <span>linguistify<span className="brand-period">.</span></span>
        </a>

        <div className="sidebar-label">{t("yourSpace").toLocaleUpperCase(localeCodes[primaryLanguage])}</div>
        <div className="nav-item active">
          <span className="nav-dot" />
          {t("speakingPractice")}
        </div>

        <div className="sidebar-bottom">
          <div className="routine-card">
            <div className="routine-icon"><Icon name="sparkle" size={18} /></div>
            <p className="routine-title">{t("littleByLittle")}</p>
            <p className="routine-copy">{t("routineCopy")}</p>
            <div className="routine-rule"><span /></div>
            <span className="routine-caption">{t("nextStep")}</span>
            <span className="routine-step">{t("sayPhrase")}</span>
          </div>
          <div className="sidebar-footer"><span className="status-dot" /> {t("ready")}</div>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div className="breadcrumb">{t("yourSpace")} <span>/</span> <strong>{t("speakingPractice")}</strong></div>
          <div className="topbar-actions">
            <label className="interface-setting">
              <span>{t("interfaceLanguage")}</span>
              <select
                value={primaryLanguage}
                onChange={(event) => changePrimaryLanguage(event.target.value)}
                aria-label={t("interfaceLanguage")}
              >
                {Object.entries(languageNames).map(([language, nativeName]) => (
                  <option key={language} value={language}>{nativeName}</option>
                ))}
              </select>
            </label>
            <button
              className="theme-toggle"
              type="button"
              onClick={toggleTheme}
              aria-label={t(theme === "dark" ? "switchToLight" : "switchToDark")}
              title={t(theme === "dark" ? "switchToLight" : "switchToDark")}
            >
              <Icon name={theme === "dark" ? "sun" : "moon"} size={16} />
              <span>{t(theme === "dark" ? "lightMode" : "darkMode")}</span>
            </button>
            <div className="topbar-note"><span className="status-dot" /> {t("topbarNote")}</div>
          </div>
        </header>

        <section className="practice-layout">
          <div className="intro">
            <div className="eyebrow"><span /> {t("speakingStudio")}</div>
            <h1>{headlineLines[0]}<br />{headlineLines[1]}</h1>
            <p>{t("introCopy")}</p>
          </div>

          <section className="practice-card" aria-label={t("speakingPractice")}>
            <div className="card-heading">
              <div>
                <span className="section-kicker">{t("todaysPractice")}</span>
                <h2>{t("letsSpeak")}</h2>
              </div>
              <span className="session-tag"><span /> {t("simpleSteps")}</span>
            </div>

            <div className="language-row">
              <label>
                <span>{t("practicing")}</span>
                <select
                  value={practiceLanguage}
                  onChange={(event) => setPracticeLanguage(event.target.value)}
                  disabled={!languages.length || recording || converting || working}
                >
                  {languages.map((language) => (
                    <option key={language.code} value={language.name}>{languageNames[language.name] || language.name}</option>
                  ))}
                </select>
              </label>
              <label>
                <span>{t("feedbackIn")}</span>
                <select
                  value={feedbackLanguage}
                  onChange={(event) => setFeedbackLanguage(event.target.value)}
                  disabled={!languages.length || recording || converting || working}
                >
                  {languages.map((language) => (
                    <option key={language.code} value={language.name}>{languageNames[language.name] || language.name}</option>
                  ))}
                </select>
              </label>
            </div>

            <div className="phrase-card">
              <div className="phrase-meta">
                <span className="phrase-label"><span className="phrase-sparkle">✳</span> {t("phraseLabel")}</span>
                <button className="text-button" type="button" onClick={loadAnotherPhrase} disabled={loadingPhrase || working || recording || converting}>
                  <Icon name="refresh" size={16} /> {t("tryAnother")}
                </button>
              </div>
              <p className={`phrase-text${loadingPhrase ? " loading-text" : ""}`}>
                {loadingPhrase
                  ? t("findingPhrase")
                  : phrase
                    ? `“${phrase}”`
                    : t("phraseUnavailable")}
              </p>
              <div className="phrase-bottom">
                <span>{t("readFirst")}</span>
                <button className="listen-button" type="button" onClick={playReference} disabled={!phrase || loadingPhrase || working || recording || converting}>
                  <Icon name="sound" size={16} /> {t("hearIt")}
                </button>
              </div>
            </div>

            <div className={`record-panel${recording ? " is-recording" : ""}`}>
              <div className="record-copy">
                <span className="record-title">
                  {recording ? t("listening") : converting ? t("preparingRecording") : t("yourTurn")}
                </span>
                <span className="record-hint">
                  {recording ? t("recordingInstruction") : t("recordingHint")}
                </span>
              </div>
              {recording && <span className="record-timer"><span /> {formattedTime}</span>}
              <button
                className={`record-button${recording ? " recording-button" : ""}`}
                type="button"
                onClick={recording ? stopRecording : startRecording}
                disabled={converting || loadingPhrase || !phrase || working}
                aria-label={recording ? t("stopRecording") : t("startRecording")}
              >
                <Icon name="mic" size={19} />
                <span>{recording ? t("stopRecording") : t("startRecording")}</span>
              </button>
            </div>

            {recordedUrl && (
              <div className="recorded-preview">
                <div><span className="preview-check"><Icon name="check" size={13} /></span><span>{t("recordingReady")}</span></div>
                <audio controls src={recordedUrl}>{t("audioPlaybackUnsupported")}</audio>
                <button className="submit-button" type="button" onClick={submitRecording} disabled={working}>
                  {working ? t("gettingFeedback") : t("getFeedback")}
                  {!working && <Icon name="arrow" size={17} />}
                </button>
              </div>
            )}

            {error && <div className="error-message" role="alert">{error}</div>}

            {working && !recordedUrl && (
              <div className="working-message"><span className="spinner" /> {t("processingRecording")}</div>
            )}
          </section>

          {result && (
            <section className="results-card" aria-live="polite">
              <div className="results-topline">
                <div>
                  <span className="section-kicker">{t("feedbackTitle")}</span>
                  <h2>{t("niceWork")}</h2>
                </div>
                <div
                  className="score-ring"
                  style={{ "--score": `${score * 3.6}deg` }}
                  aria-label={`${t("feedbackTitle")}: ${score} ${t("outOf100")}`}
                >
                  <div><strong>{score}</strong><span>{t("outOf100")}</span></div>
                </div>
              </div>
              <div className="recognized-line">
                <span className="result-label">{t("weHeard")}</span>
                <p>{result.recognized || t("couldntHear")}</p>
              </div>
              {result.words?.length > 0 && (
                <div className="word-scores">
                  <span className="result-label">{t("wordByWord")}</span>
                  <div className="word-list">
                    {result.words.map((word, index) => (
                      <span className="word-chip" key={`${word.word}-${index}`}>
                        {word.word}<strong>{Math.round(word.score)}</strong>
                      </span>
                    ))}
                  </div>
                </div>
              )}
              <div className="feedback-copy">
                <span className="result-label">{t("thoughtsForYou")}</span>
                <p>{result.feedback}</p>
              </div>
              <button className="practice-again" type="button" onClick={loadAnotherPhrase}>
                {t("practiceAgain")} <Icon name="arrow" size={16} />
              </button>
            </section>
          )}

          <footer className="main-footer">
            <span>{t("footerMade")}</span>
            <span>{t("footerProgress")}</span>
          </footer>
        </section>
      </main>
    </div>
  );
}

export default App;
