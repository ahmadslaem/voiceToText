import { pipeline } from "@huggingface/transformers";

const MODEL_ID = "onnx-community/whisper-tiny";
const SAMPLE_RATE = 16000;

let transcriber;
let processing = false;
const audioQueue = [];

self.onmessage = async (event) => {
  const { type, samples } = event.data;

  if (type === "load") {
    try {
      transcriber = await pipeline(
        "automatic-speech-recognition",
        MODEL_ID,
        {
          progress_callback: (progress) => {
            self.postMessage({ type: "progress", progress });
          },
        },
      );
      self.postMessage({ type: "ready" });
    } catch (error) {
      self.postMessage({
        type: "error",
        message: error instanceof Error ? error.message : "تعذّر تحميل نموذج الصوت.",
      });
    }
    return;
  }

  if (type === "audio" && samples instanceof Float32Array) {
    audioQueue.push(samples);
    processAudioQueue();
  }
};

async function processAudioQueue() {
  if (processing || !transcriber) return;
  processing = true;

  while (audioQueue.length > 0) {
    const samples = audioQueue.shift();
    try {
      const result = await transcriber(samples, {
        sampling_rate: SAMPLE_RATE,
        language: "arabic",
        task: "transcribe",
        max_new_tokens: 96,
        no_repeat_ngram_size: 3,
      });
      if (result.text.trim()) {
        self.postMessage({ type: "transcript", text: result.text.trim() });
      }
    } catch (error) {
      self.postMessage({
        type: "error",
        message: error instanceof Error ? error.message : "تعذّر تفريغ هذا المقطع الصوتي.",
      });
      audioQueue.length = 0;
    }
  }

  processing = false;
}
