import json
import logging
import os
import random

import pandas as pd
from fastapi import FastAPI, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import Response
from fastapi.staticfiles import StaticFiles
from google.cloud import secretmanager, texttospeech
from google.oauth2 import service_account
from pydantic import BaseModel

from app.assessment import getAssessment


logger = logging.getLogger(__name__)
APP_DIR = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = os.path.join(APP_DIR, "static")
PHRASES_PATH = os.path.join(APP_DIR, "languagePhrases.csv")
LANGUAGES = {
    "English": ("en-US", "en-US-Standard-A"),
    "Spanish": ("es-ES", "es-ES-Standard-A"),
    "Chinese (Mandarin, Simplified)": ("zh-CN", "cmn-CN-Standard-A"),
    "French": ("fr-FR", "fr-FR-Standard-A"),
    "Italian": ("it-IT", "it-IT-Standard-C"),
    "German": ("de-DE", "de-DE-Standard-B"),
    "Japanese": ("ja-JP", "ja-JP-Standard-A"),
    "Russian": ("ru-RU", "ru-RU-Standard-A"),
}
app = FastAPI(title="Linguistify API")


class ReferenceRequest(BaseModel):
    phrase: str
    language: str


def _validate_language(language: str) -> tuple:
    language_config = LANGUAGES.get(language)
    if language_config is None:
        raise HTTPException(status_code=422, detail="Choose a supported language.")
    return language_config


@app.get("/api/languages")
def get_languages():
    return [{"name": name, "code": config[0]} for name, config in LANGUAGES.items()]


@app.get("/api/phrase")
def get_phrase(language: str):
    _validate_language(language)
    phrases = pd.read_csv(PHRASES_PATH, on_bad_lines="skip", keep_default_na=False)
    options = phrases.loc[phrases["origin"] == language, "text"].tolist()
    if not options:
        raise HTTPException(status_code=404, detail="No practice phrases are available.")
    return {"phrase": random.choice(options)}


@app.post("/api/assess")
async def assess_pronunciation(
    request: Request,
    phrase: str,
    language: str,
    feedback_language: str,
):
    practice_language, _ = _validate_language(language)
    if feedback_language not in LANGUAGES:
        raise HTTPException(status_code=422, detail="Choose a supported feedback language.")
    if not phrase.strip():
        raise HTTPException(status_code=422, detail="A practice phrase is required.")

    audio_data = await request.body()
    if len(audio_data) < 44 or not audio_data.startswith(b"RIFF"):
        raise HTTPException(status_code=400, detail="Record your response before requesting feedback.")

    try:
        result = await run_in_threadpool(
            getAssessment,
            phrase,
            feedback_language,
            practice_language,
            audio_data,
        )
    except Exception as error:
        logger.exception("Pronunciation assessment failed")
        raise HTTPException(
            status_code=502,
            detail="The assessment service is unavailable. Please try again.",
        ) from error
    return result


@app.post("/api/reference")
async def get_reference_audio(payload: ReferenceRequest):
    practice_language, speaker = _validate_language(payload.language)
    if not payload.phrase.strip():
        raise HTTPException(status_code=422, detail="A practice phrase is required.")

    def synthesize():
        secrets = secretmanager.SecretManagerServiceClient()
        secret = secrets.access_secret_version(
            name="projects/pronunciation-assessment-2024/secrets/google_credentials/versions/latest"
        )
        credentials_info = json.loads(secret.payload.data.decode("UTF-8"))
        credentials = service_account.Credentials.from_service_account_info(credentials_info)
        client = texttospeech.TextToSpeechClient(credentials=credentials)
        voice_language = "cmn-CN" if practice_language == "zh-CN" else practice_language
        response = client.synthesize_speech(
            input=texttospeech.SynthesisInput(text=payload.phrase),
            voice=texttospeech.VoiceSelectionParams(
                language_code=voice_language,
                name=speaker,
            ),
            audio_config=texttospeech.AudioConfig(
                audio_encoding=texttospeech.AudioEncoding.MP3,
                sample_rate_hertz=22050,
            ),
        )
        return response.audio_content

    try:
        audio_content = await run_in_threadpool(synthesize)
    except Exception as error:
        logger.exception("Reference audio synthesis failed")
        raise HTTPException(
            status_code=502,
            detail="Reference audio is unavailable. Please try again.",
        ) from error
    return Response(content=audio_content, media_type="audio/mpeg")


if os.path.isdir(STATIC_DIR):
    app.mount("/", StaticFiles(directory=STATIC_DIR, html=True), name="frontend")
