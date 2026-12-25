import os
import tempfile
from groq import Groq
import azure.cognitiveservices.speech as speechsdk
from google.cloud import secretmanager

service_region = "eastus"

def get_pronunciation_score(theScore, model, sentence, word_scores, user_lang, practice_lang):
    language_names = {
        'en-US': 'English',
        'es-ES': 'Spanish',
        'zh-CN': 'Chinese (Mandarin, Simplified)',
        'fr-FR': 'French',
        'it-IT': 'Italian',
        'de-DE': 'German',
        'ja-JP': 'Japanese',
        'ru-RU': 'Russian',
    }
    language = language_names[practice_lang]

    messages = [
        {
            "role": "system",
            "content": "You are a linguistic professor that helps the user become more fluent in the " + language + " language. 0 is a very bad pronunciation. 100 is a very good pronunciation. Anything below 50 means it needs pronunciation improvement. Also seperate this output as one section for results and another for tips"
        },
        {
            "role": "user",
            "content": f"Sentence: {sentence}\n\nWord Scores:\n{word_scores}\n\nOverall Score: {theScore}\n\nPrompt: Analyze the score {theScore} and provide feedback in " + user_lang + " on how to improve pronunciation for the sentence."
        }
    ]

    secrets = secretmanager.SecretManagerServiceClient()
    groq_secret = secrets.access_secret_version(
        name='projects/pronunciation-assessment-2024/secrets/groq_api_key/versions/latest'
    )
    client = Groq(api_key=groq_secret.payload.data.decode("UTF-8"))
    result = client.chat.completions.create(model=model, messages=messages, temperature=0.7, max_tokens=1200)
    return result

def getAssessment(phrase, user_lang, practice_lang, audio_data):
    speech_name = 'projects/pronunciation-assessment-2024/secrets/speech_key/versions/latest'
    secrets = secretmanager.SecretManagerServiceClient()
    speech_secret = secrets.access_secret_version(name=speech_name)
    speech_payload = speech_secret.payload.data.decode("UTF-8")
    speech_config = speechsdk.SpeechConfig(subscription=speech_payload, region=service_region)
    speech_config.speech_recognition_language = practice_lang
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as audio_file:
        audio_file.write(audio_data)
        audio_path = audio_file.name

    try:
        audio_config = speechsdk.AudioConfig(filename=audio_path)
        speech_recognizer = speechsdk.SpeechRecognizer(
            speech_config=speech_config,
            language=practice_lang,
            audio_config=audio_config,
        )

        pronunciation_config = speechsdk.PronunciationAssessmentConfig(
            reference_text=phrase,
            grading_system=speechsdk.PronunciationAssessmentGradingSystem.HundredMark,
            granularity=speechsdk.PronunciationAssessmentGranularity.Phoneme,
            enable_miscue=False,
        )
        pronunciation_config.enable_prosody_assessment()
        pronunciation_config.apply_to(speech_recognizer)
        result = speech_recognizer.recognize_once()
    finally:
        os.unlink(audio_path)

    print("Recognized: {}".format(result.text))
    pronunciation_result = speechsdk.PronunciationAssessmentResult(result)
    print(f"Pronunciation Accuracy: {pronunciation_result.accuracy_score}")
    print(f"Pronunciation Completeness: {pronunciation_result.completeness_score}")
    print(f"Pronunciation Fluency: {pronunciation_result.fluency_score}")
    sentence = result.text
    accuracy_overall = pronunciation_result.accuracy_score
    words = pronunciation_result.words
    word_scores = []

    print(f"Sentence: {sentence}")
    print(f"Overall Pronunciation Score: {accuracy_overall}")
    for word in words:
        print(word.word, ':', word.accuracy_score)
        word_scores.append({"word": word.word, "score": word.accuracy_score})

    feedback = get_pronunciation_score(
        accuracy_overall,
        "llama-3.1-70b-versatile",
        sentence,
        "\n".join(f"{word['word']} : {word['score']}" for word in word_scores),
        user_lang,
        practice_lang,
    )
    return {
        "score": accuracy_overall,
        "recognized": sentence,
        "words": word_scores,
        "feedback": feedback.choices[0].message.content,
    }