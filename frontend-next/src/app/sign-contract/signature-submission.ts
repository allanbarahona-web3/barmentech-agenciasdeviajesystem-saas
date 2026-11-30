import type { SigningResponse } from "@/lib/public-signing-api";

type PendingRef = { current: boolean };

type SignatureSubmissionInput = {
  pendingRef: PendingRef;
  token: string;
  signerName: string;
  exportSignature: () => Promise<string>;
  finalizeSignature: (
    token: string,
    signerName: string,
    signatureImageBase64: string,
  ) => Promise<SigningResponse>;
};

/**
 * Keeps a customer signature submission to one in-flight request. The caller
 * owns the UI state and may deliberately invoke it again after a failure.
 */
export async function submitContractSignatureOnce({
  pendingRef,
  token,
  signerName,
  exportSignature,
  finalizeSignature,
}: SignatureSubmissionInput): Promise<SigningResponse | null> {
  if (pendingRef.current) return null;

  pendingRef.current = true;
  try {
    const signatureImageBase64 = await exportSignature();
    return await finalizeSignature(token, signerName, signatureImageBase64);
  } finally {
    pendingRef.current = false;
  }
}
