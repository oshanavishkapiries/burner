import { DetailedError, Upload } from "tus-js-client";

const running = new Set<string>();

export async function uploadFile(file: File, showError: (message: string) => void) {
  const fingerprint = JSON.stringify([file.name, file.size, file.lastModified]);
  if (running.has(fingerprint)) return;
  running.add(fingerprint);
  const release = () => running.delete(fingerprint);
  const upload = new Upload(file, {
    endpoint: "/api/uploads",
    chunkSize: 50_000_000,
    retryDelays: [0, 1000, 3000, 10_000, 30_000, 60_000],
    fingerprint: async () => `barner-${location.origin}-${fingerprint}`,
    removeFingerprintOnSuccess: true,
    metadata: { filename: file.name },
    onSuccess: release,
    onError(error) {
      release();
      const response = error instanceof DetailedError ? error.originalResponse : null;
      showError(response?.getBody()?.trim() || "Upload interrupted. Choose the same file to resume.");
    },
  });
  try {
    const [previous] = await upload.findPreviousUploads();
    if (previous) upload.resumeFromPreviousUpload(previous);
    upload.start();
  } catch {
    release();
    showError("Could not start the upload. Try again.");
  }
}
