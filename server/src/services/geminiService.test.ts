import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyGeminiFailure } from './geminiService';

test('classifies invalid API key close reasons without exposing the key', () => {
  const failure = classifyGeminiFailure('', 'API key not valid. Please pass a valid API key.');
  assert.equal(failure.code, 'GEMINI_AUTH_INVALID');
  assert.equal(failure.closeCode, 4003);
  assert.match(failure.message, /GEMINI_API_KEY/);
  assert.doesNotMatch(failure.message, /Please pass a valid API key/);
});

test('classifies Gemini access, model, and quota failures', () => {
  assert.equal(classifyGeminiFailure('PERMISSION_DENIED').code, 'GEMINI_ACCESS_DENIED');
  assert.equal(classifyGeminiFailure('NOT_FOUND', 'model is not available').code, 'GEMINI_MODEL_INVALID');
  assert.equal(classifyGeminiFailure('RESOURCE_EXHAUSTED').code, 'GEMINI_QUOTA');
});
