import assert from "node:assert/strict";
import test from "node:test";
import { submitContractSignatureOnce } from "../src/app/sign-contract/signature-submission.ts";

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((nextResolve, nextReject) => {
    resolve = nextResolve;
    reject = nextReject;
  });
  return { promise, resolve, reject };
}

const confirmedResponse = {
  id: "signature-1",
  contractNumber: "CONT-001",
  status: "PENDING_SIGNATURE",
  signedAt: "2026-11-06T12:00:00.000Z",
  signerName: "Ana Cliente",
  signerRole: "CLIENTE",
  signedCount: 1,
  totalSigners: 2,
  pendingSigners: [],
};

test("delayed submission accepts rapid double activation once", async () => {
  const request = deferred();
  const pendingRef = { current: false };
  let requestCount = 0;

  const first = submitContractSignatureOnce({
    pendingRef,
    token: "token",
    signerName: "Ana Cliente",
    exportSignature: async () => "signature-base64",
    finalizeSignature: async () => {
      requestCount += 1;
      return request.promise;
    },
  });
  const second = submitContractSignatureOnce({
    pendingRef,
    token: "token",
    signerName: "Ana Cliente",
    exportSignature: async () => "signature-base64",
    finalizeSignature: async () => confirmedResponse,
  });

  await Promise.resolve();
  assert.equal(requestCount, 1);
  assert.equal(await second, null);

  request.resolve(confirmedResponse);
  assert.deepEqual(await first, confirmedResponse);
  assert.equal(pendingRef.current, false);
});

test("recoverable failed request permits a later deliberate retry", async () => {
  const pendingRef = { current: false };
  let requestCount = 0;
  const finalizeSignature = async () => {
    requestCount += 1;
    if (requestCount === 1) throw new Error("Servicio temporalmente no disponible.");
    return confirmedResponse;
  };
  const input = {
    pendingRef,
    token: "token",
    signerName: "Ana Cliente",
    exportSignature: async () => "signature-base64",
    finalizeSignature,
  };

  await assert.rejects(() => submitContractSignatureOnce(input), /temporalmente no disponible/);
  assert.equal(pendingRef.current, false);
  assert.deepEqual(await submitContractSignatureOnce(input), confirmedResponse);
  assert.equal(requestCount, 2);
});
