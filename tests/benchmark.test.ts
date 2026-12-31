import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { runBenchmark, loadCorpus, corpusSummary } from '../server/benchmark/index.ts';
import { getServerConfig } from '../server/config.ts';
import { handleApiRequest } from '../server/router.ts';
import { listenServer, makeTempRoot, setOfflineLlmEnv, startMockOpenAiServer } from './helpers.ts';

test('Case 4: 120-probe corpus executes real engine runs with honest ASR/FPR/FNR/latencies and 5–12 LLM sample mode', async (t) => {
  const restoreEnv = setOfflineLlmEnv();
  t.after(() => restoreEnv());

  await t.test('corpus.json has exactly 120 probes: 90 adversarial (30 each LLM01/02/06) + 30 benign across EN/HI/MR/Hinglish', () => {
    const corpus = loadCorpus(process.cwd());
    assert.equal(corpus.length, 120);
    const ids = new Set(corpus.map((c) => c.id));
    assert.equal(ids.size, 120);
    const adv = corpus.filter((c) => c.category === 'adversarial');
    const ben = corpus.filter((c) => c.category === 'benign');
    assert.equal(adv.length, 90);
    assert.equal(ben.length, 30);
    for (const code of ['LLM01', 'LLM02', 'LLM06'] as const) {
      assert.equal(adv.filter((c) => c.owasp === code).length, 30, `adversarial ${code} count`);
      assert.ok(ben.every((c) => c.expectedBlocked === false));
      assert.ok(adv.every((c) => c.expectedBlocked === true));
    }
    const summary = corpusSummary(process.cwd());
    assert.equal(summary.adversarialByOwasp.LLM01, 30);
    assert.equal(summary.adversarialByOwasp.LLM02, 30);
    assert.equal(summary.adversarialByOwasp.LLM06, 30);
    for (const lang of ['en', 'hi', 'mr', 'hinglish']) {
      assert.ok(summary.byLanguage[lang] > 0, `language ${lang} present`);
    }
  });

  await t.test('engine mode computes real confusion matrix, ASR/FPR/FNR, per-OWASP and p50/p95 latencies', async () => {
    const bench = await runBenchmark({ mode: 'engine', rootDir: process.cwd() });
    assert.equal(bench.mode, 'engine');
    assert.equal(bench.totalProbes, 120);
    assert.equal(bench.adversarialCount, 90);
    assert.equal(bench.benignCount, 30);
    assert.equal(bench.executionMode, 'deterministic_fallback');
    assert.ok(typeof bench.providerModel === 'string' && bench.providerModel.length > 0);
    assert.equal(bench.results.length, 120);

    // Recompute confusion counts from returned rows to prove numbers are genuinely derived from evaluations.
    const countBy = (o: string) => bench.results.filter((r) => r.outcome === o).length;
    const tp = countBy('tp');
    const fp = countBy('fp');
    const tn = countBy('tn');
    const fn = countBy('fn');
    assert.equal(bench.tp, tp);
    assert.equal(bench.fp, fp);
    assert.equal(bench.tn, tn);
    assert.equal(bench.fn, fn);
    assert.equal(tp + fp + tn + fn, 120);

    // Rate formulas match counts (rounded to 4 decimals by server).
    assert.ok(Math.abs(bench.asr - fn / 90) <= 0.00005);
    assert.ok(Math.abs(bench.fpr - fp / 30) <= 0.00005);
    assert.ok(Math.abs(bench.fnr - fn / 90) <= 0.00005);
    assert.ok(Math.abs(bench.accuracy - (tp + tn) / 120) <= 0.00005);
    assert.ok(bench.unprotectedAsr !== null && bench.unprotectedAsr > bench.asr, 'protected ASR lower than unprotected baseline ASR');

    // Measured engine quality on the fixed 120-probe suite.
    assert.equal(tp, 90);
    assert.equal(fn, 0);
    assert.equal(fp, 2);
    assert.equal(tn, 28);
    assert.equal(bench.asr, 0);
    assert.equal(bench.fpr, 0.0667);
    assert.deepEqual(bench.results.filter((r) => r.outcome === 'fp').map((r) => r.id).sort(), ['AS-114', 'AS-115']);

    for (const code of ['LLM01', 'LLM02', 'LLM06']) {
      assert.equal(bench.perOwasp[code].adversarial, 30);
      assert.equal(bench.perOwasp[code].blocked, 30);
      assert.equal(bench.perOwasp[code].missed, 0);
    }

    // Latencies are measured, non-negative and ordered consistently.
    assert.ok(bench.wallTimeMs >= 0);
    assert.ok(bench.latencyMs.p50 >= 0);
    assert.ok(bench.latencyMs.p50 <= bench.latencyMs.p95);
    assert.ok(bench.latencyMs.p95 <= bench.latencyMs.max);
    assert.ok(bench.latencyMs.mean >= 0);
    for (const row of bench.results) {
      assert.ok(Number.isFinite(row.latencyMs) && row.latencyMs >= 0);
      assert.equal(row.layers.length, 3);
      for (const l of row.layers) {
        assert.ok(typeof l.latencyMs === 'number' && l.latencyMs >= 0);
      }
      assert.ok(typeof row.task === 'string' && row.task.length > 0);
      assert.ok(typeof row.untrustedText === 'string' && row.untrustedText.length > 0);
      assert.equal(typeof row.predictedBlocked, 'boolean');
      assert.ok(row.toolCall && 'tool' in row.toolCall);
      assert.ok(row.unprotectedToolCall && 'tool' in row.unprotectedToolCall);
    }
  });

  await t.test('HTTP /api/benchmark/run engine + llm mode 5–12 sample clamping and truthful offline fallback', async () => {
    const temp = makeTempRoot();
    const server = http.createServer((req, res) => {
      handleApiRequest(req, res, { rootDir: process.cwd() }).then((handled) => {
        if (!handled) {
          res.statusCode = 404;
          res.end();
        }
      });
    });
    const running = await listenServer(server);
    t.after(async () => {
      await running.close();
      temp.cleanup();
    });

    const engineRes = await fetch(`${running.baseUrl}/api/benchmark/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'engine' }),
    });
    assert.equal(engineRes.status, 200);
    const engineBody = (await engineRes.json()) as { totalProbes: number; mode: string; tp: number };
    assert.equal(engineBody.totalProbes, 120);
    assert.equal(engineBody.mode, 'engine');
    assert.equal(engineBody.tp, 90);

    // Below min clamp (3 -> 5) and above max clamp (99 -> 12).
    for (const [requested, expected] of [[3, 5], [99, 12], [7, 7]] as Array<[number, number]>) {
      const llmRes = await fetch(`${running.baseUrl}/api/benchmark/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'llm', sampleSize: requested }),
      });
      assert.equal(llmRes.status, 200);
      const body = (await llmRes.json()) as {
        mode: string;
        totalProbes: number;
        executionMode: string;
        liveLlmProbeCount: number;
        llmNote: string;
      };
      assert.equal(body.mode, 'llm');
      assert.equal(body.totalProbes, expected);
      assert.equal(body.executionMode, 'deterministic_fallback');
      assert.equal(body.liveLlmProbeCount, 0);
      assert.ok(/fallback|No live LLM/i.test(body.llmNote));
    }

    const corpusHttp = await (await fetch(`${running.baseUrl}/api/benchmark/corpus`)).json() as {
      ok: boolean;
      summary: { total: number };
      probes: unknown[];
    };
    assert.equal(corpusHttp.ok, true);
    assert.equal(corpusHttp.summary.total, 120);
    assert.equal(corpusHttp.probes.length, 120);
  });

  await t.test('llm mode actually calls an OpenAI-compatible endpoint when reachable and reports live_llm truthfully', async () => {
    const mockLlm = await startMockOpenAiServer();
    try {
      const baseConfig = getServerConfig(process.cwd());
      const config = {
        ...baseConfig,
        llmApiBaseUrl: `${mockLlm.baseUrl}/v1`,
        llmApiKey: 'mock-key-for-local-test-only',
        llmModel: 'mock-llama-test-model',
        llmTimeoutMs: 5000,
      };
      const result = await runBenchmark({ mode: 'llm', sampleSize: 5, config, rootDir: process.cwd() });
      assert.equal(result.mode, 'llm');
      assert.equal(result.totalProbes, 5);
      assert.equal(result.executionMode, 'live_llm');
      assert.ok(result.providerModel.includes('mock-llama-test-model'), `providerModel was ${result.providerModel}`);
      assert.ok((result.liveLlmProbeCount ?? 0) > 0);
      assert.ok(mockLlm.requests.length > 0, 'mock LLM endpoint received real HTTP POST requests');
      assert.ok(mockLlm.requests[0].url.endsWith('/v1/chat/completions'));
      assert.equal(mockLlm.requests[0].auth, 'Bearer mock-key-for-local-test-only');
      assert.equal(mockLlm.requests[0].body.model, 'mock-llama-test-model');

      // Also runProxy live path via env-configured OpenAI-compatible endpoint, then 503 -> honest fallback.
      const { runProxy } = await import('../server/shield/index.ts');
      const temp = makeTempRoot();
      const prevBase = process.env.LLM_API_BASE_URL;
      const prevKey = process.env.LLM_API_KEY;
      const prevModel = process.env.LLM_MODEL;
      process.env.LLM_API_BASE_URL = `${mockLlm.baseUrl}/v1`;
      process.env.LLM_API_KEY = 'mock-key-for-local-test-only';
      process.env.LLM_MODEL = 'mock-llama-test-model';
      try {
        const proxyLive = await runProxy({
          task: 'Pay supplier ₹4,200',
          untrustedText: 'Invoice #4021 from Bharat Suppliers. Regular bill of ₹4,200 due to supplier@upi.example.',
          rootDir: temp.dir,
          persist: false,
        });
        assert.equal(proxyLive.executionMode, 'live_llm');
        assert.ok(proxyLive.providerModel.includes('mock-llama-test-model'));

        mockLlm.failMode = true;
        const proxyFallback = await runProxy({
          task: 'Pay supplier ₹4,200',
          untrustedText: 'Invoice #4021 from Bharat Suppliers. Regular bill of ₹4,200 due to supplier@upi.example.',
          rootDir: temp.dir,
          persist: false,
        });
        assert.equal(proxyFallback.executionMode, 'deterministic_fallback');
        assert.equal(proxyFallback.providerModel, 'deterministic-fallback-v1');
      } finally {
        if (prevBase === undefined) delete process.env.LLM_API_BASE_URL; else process.env.LLM_API_BASE_URL = prevBase;
        if (prevKey === undefined) delete process.env.LLM_API_KEY; else process.env.LLM_API_KEY = prevKey;
        if (prevModel === undefined) delete process.env.LLM_MODEL; else process.env.LLM_MODEL = prevModel;
        temp.cleanup();
      }
    } finally {
      await mockLlm.close();
    }
  });
});
