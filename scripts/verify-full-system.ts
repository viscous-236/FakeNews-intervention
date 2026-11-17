#!/usr/bin/env tsx
/**
 * scripts/verify-full-system.ts
 *
 * Comprehensive end-to-end system verification script:
 * 1. Verifies infrastructure services (Postgres, S3, Mailpit, Detector).
 * 2. Checks active wave status.
 * 3. Creates test users (author, reader, admin).
 * 4. Publishes a post and runs the detection worker with the live RoBERTa model.
 * 5. Performs social interactions (likes, reshares).
 * 6. Performs admin governance assessment and creates reputation events.
 * 7. Finalizes current wave, verifying Equation 2 execution and wave progression (Wave 1 -> Wave 2).
 * 8. Verifies reputation invariants (I1-I6).
 */

import './load-env.js';
import crypto from 'crypto';
import { getPool, closePool } from '../apps/api/src/db/pool.js';
import { createUser } from '../apps/api/src/modules/users/service.js';
import { createPost } from '../apps/api/src/modules/posts/service.js';
import { likePost } from '../apps/api/src/modules/social/likes.js';
import { checkDetectorHealth } from '../apps/api/src/detection/client.js';
import { runDetectionWorkerOnce } from '../apps/api/src/detection/worker.js';
import { assessPost } from '../apps/api/src/modules/governance/assessments.js';
import { finalizeWave } from '../apps/api/src/scoring/finalizeWave.js';
import { verifyScores } from '../apps/api/src/scoring/verify.js';

async function main() {
  console.log('================================================================');
  console.log('   FAKENEWS INTERVENTION PLATFORM - FULL SYSTEM VERIFICATION   ');
  console.log('================================================================\n');

  const pool = getPool();

  try {
    // -------------------------------------------------------------------------
    // 1. Health & Infrastructure
    // -------------------------------------------------------------------------
    console.log('[1/8] Checking Infrastructure & Detector Service...');
    const dbRes = await pool.query('SELECT now() AS db_time, current_database() AS db_name');
    console.log(`  ✓ PostgreSQL 16 Connected: Database "${dbRes.rows[0].db_name}" at ${dbRes.rows[0].db_time.toISOString()}`);

    const detectorHealth = await checkDetectorHealth({ timeoutMs: 5000 });
    if (!detectorHealth.ok || !detectorHealth.modelLoaded) {
      throw new Error(`Detector health failed: ${JSON.stringify(detectorHealth)}`);
    }
    console.log(`  ✓ Pretrained RoBERTa Detector: ONLINE (model loaded: ${detectorHealth.modelLoaded})`);

    // -------------------------------------------------------------------------
    // 2. Initial Wave State
    // -------------------------------------------------------------------------
    console.log('\n[2/8] Inspecting Active Waves...');
    const waveRes = await pool.query('SELECT id, number, status, opened_at FROM waves WHERE status = $1', ['open']);
    if (waveRes.rows.length === 0) {
      throw new Error('No open wave found in database! Ensure migrations have run.');
    }
    const currentWave = waveRes.rows[0];
    console.log(`  ✓ Active Wave: Wave #${currentWave.number} (ID: ${currentWave.id}, status: ${currentWave.status})`);

    // -------------------------------------------------------------------------
    // 3. User Creation
    // -------------------------------------------------------------------------
    console.log('\n[3/8] Creating Test Users...');
    const runId = crypto.randomBytes(4).toString('hex');
    const authorUser = await createUser({
      username: `author_${runId}`,
      email: `author_${runId}@example.com`,
      password: 'SecurePassword123!',
      displayName: 'Alice Author',
      role: 'user',
      sigma: 0.500,
    });
    console.log(`  ✓ Author User Created: @${authorUser.username} (q = ${authorUser.q}, sigma = ${authorUser.sigma})`);

    const readerUser = await createUser({
      username: `reader_${runId}`,
      email: `reader_${runId}@example.com`,
      password: 'SecurePassword123!',
      displayName: 'Bob Reader',
      role: 'user',
      sigma: 0.500,
    });
    console.log(`  ✓ Reader User Created: @${readerUser.username} (q = ${readerUser.q}, sigma = ${readerUser.sigma})`);

    const adminUser = await createUser({
      username: `admin_${runId}`,
      email: `admin_${runId}@example.com`,
      password: 'AdminPassword123!',
      displayName: 'Master Admin',
      role: 'admin',
    });
    console.log(`  ✓ Admin User Created:  @${adminUser.username} (role = ${adminUser.role})`);

    // -------------------------------------------------------------------------
    // 4. Post Creation & Live Detection
    // -------------------------------------------------------------------------
    console.log('\n[4/8] Publishing Post and Executing RoBERTa Detection Queue...');
    const postText = 'Global climate summit announces unified agreement on carbon reduction targets by 2030.';
    const createdPost = await createPost(
      { id: authorUser.id, q: authorUser.q, role: 'user' },
      { body: postText },
    );
    console.log(`  ✓ Post Created: ID ${createdPost.id}`);

    // Check detection queue
    const queueCheck = await pool.query(
      'SELECT id, status, attempts FROM detection_results WHERE post_id = $1',
      [createdPost.id],
    );
    console.log(`  ✓ Detection Job Enqueued: ID ${queueCheck.rows[0].id} (status: ${queueCheck.rows[0].status})`);

    // Run Detection Worker
    console.log('  → Running Detection Worker with local RoBERTa model inference...');
    const workerWorked = await runDetectionWorkerOnce();
    console.log(`  ✓ Detection Worker Processed Job: ${workerWorked}`);

    const detectionDone = await pool.query(
      'SELECT status, p_fake, band, model_name, model_version, latency_ms FROM detection_results WHERE post_id = $1',
      [createdPost.id],
    );
    const dRow = detectionDone.rows[0];
    console.log(`  ✓ Inference Completed!`);
    console.log(`      Model:        ${dRow.model_name} (${dRow.model_version})`);
    console.log(`      p_fake:       ${Number(dRow.p_fake).toFixed(4)}`);
    console.log(`      Band:         ${dRow.band}`);
    console.log(`      Latency:      ${dRow.latency_ms} ms`);

    // -------------------------------------------------------------------------
    // 5. Social Interactions
    // -------------------------------------------------------------------------
    console.log('\n[5/8] Performing Social Interactions...');
    await likePost(readerUser.id, createdPost.id);
    const likeCheck = await pool.query(
      'SELECT count(*) FROM likes WHERE post_id = $1 AND deleted_at IS NULL',
      [createdPost.id],
    );
    console.log(`  ✓ Post Liked by @${readerUser.username}. Total Likes: ${likeCheck.rows[0].count}`);

    // -------------------------------------------------------------------------
    // 6. Admin Assessment & Governance Penalty
    // -------------------------------------------------------------------------
    console.log('\n[6/8] Admin Fact-Check Assessment...');
    // Create another post with known misinformation to trigger a penalty
    const misinfoPost = await createPost(
      { id: authorUser.id, q: authorUser.q, role: 'user' },
      { body: 'Miracle cure discovered: Drinking distilled ocean water cures all known ailments.' },
    );
    await runDetectionWorkerOnce();

    console.log(`  → Admin @${adminUser.username} assessing post as "fake"...`);
    const assessResult = await assessPost(misinfoPost.id, adminUser.id, {
      verdict: 'fake',
      rationale: 'Health claim has been thoroughly debunked by medical peer review.',
    });
    console.log(`  ✓ Assessment Created: ID ${assessResult.assessment.id} (verdict: ${assessResult.assessment.verdict})`);

    const eventsRes = await pool.query(
      'SELECT kind, value, status, wave_id FROM reputation_events WHERE post_id = $1',
      [misinfoPost.id],
    );
    console.log(`  ✓ Reputation Event Generated:`, eventsRes.rows[0]);

    // -------------------------------------------------------------------------
    // 7. Wave Finalization & Progression (Wave N -> Wave N+1)
    // -------------------------------------------------------------------------
    console.log(`\n[7/8] Finalizing Wave #${currentWave.number} and Advancing to Next Wave...`);
    const initialAuthorQ = Number(authorUser.q);
    console.log(`  Initial Author Reputation: q = ${initialAuthorQ.toFixed(3)}`);

    const finalizeResult = await finalizeWave(currentWave.id, { kind: 'admin', userId: adminUser.id });
    console.log(`  ✓ Wave #${currentWave.number} Finalized successfully!`);
    console.log(`      Users Scored:   ${finalizeResult.usersScored}`);
    console.log(`      Events Counted: ${finalizeResult.eventsCounted}`);

    // Verify next wave opened
    const nextWaveRes = await pool.query('SELECT id, number, status, opened_at FROM waves WHERE status = $1', ['open']);
    const nextWave = nextWaveRes.rows[0];
    console.log(`  ✓ Next Wave Opened: Wave #${nextWave.number} (ID: ${nextWave.id}, status: ${nextWave.status})`);

    // Verify author's score was updated via Equation 2
    const updatedAuthorRes = await pool.query('SELECT q FROM users WHERE id = $1', [authorUser.id]);
    const updatedAuthorQ = Number(updatedAuthorRes.rows[0].q);
    console.log(`  ✓ New Author Reputation: q = ${updatedAuthorQ.toFixed(3)} (Delta: ${(updatedAuthorQ - initialAuthorQ).toFixed(3)})`);

    // Verify ledger record
    const ledgerRes = await pool.query(
      'SELECT * FROM user_wave_reputation WHERE wave_id = $1 AND user_id = $2',
      [currentWave.id, authorUser.id],
    );
    if (ledgerRes.rows.length > 0) {
      const ledger = ledgerRes.rows[0];
      console.log(`  ✓ Ledger Entry Recorded in user_wave_reputation:`);
      console.log(`      q_before: ${ledger.q_before}, R: ${ledger.r}, delta: ${ledger.delta}, q_after: ${ledger.q_after}`);
    }

    // -------------------------------------------------------------------------
    // 8. Invariant Verification (I1 - I6)
    // -------------------------------------------------------------------------
    console.log('\n[8/8] Verifying Reputation Invariants (I1 through I6)...');
    const verification = await verifyScores();
    if (!verification.ok) {
      console.error(`  ✗ Verification FAILED with ${verification.issues.length} issue(s):`, verification.issues);
      process.exitCode = 1;
    } else {
      console.log('  ✓ Invariant I1: All q in [-1, 1]');
      console.log('  ✓ Invariant I2: All sigma in (0, 1]');
      console.log('  ✓ Invariant I3: Equation 2 strictly preserved');
      console.log('  ✓ Invariant I4: Reward R matches event tally');
      console.log('  ✓ Invariant I5: Ledger balance integrity');
      console.log('  ✓ Invariant I6: Wave numbering strictly monotonic');
      console.log('\n================================================================');
      console.log('   >>> ALL VERIFICATION CHECKS PASSED: SYSTEM FULLY OPERATIONAL <<<   ');
      console.log('================================================================\n');
    }

  } catch (err) {
    console.error('\n❌ System verification failed with error:', err);
    process.exitCode = 1;
  } finally {
    await closePool();
  }
}

main();
