import dns from 'dns';
try {
  dns.setServers(['8.8.8.8', '1.1.1.1']);
} catch {
  // Ignore if custom DNS restricted
}

import mongoose from 'mongoose';
import { Conversation } from '../models/Conversation';
import { config, isMongoDBConfigured } from '../config';
import {
  computeLegacyMessageHash,
  computeThreadIntegrityHash,
  createAuditEntry,
  verifyConversationIntegrity,
  generateIntegritySignature,
} from '../utils/integrity';

/**
 * Migration Script: Non-destructive Integrity Upgrade
 * 
 * Inspects all existing conversations in MongoDB Atlas.
 * - Preserves exact original prompt & response texts, sequence numbers, and timestamps.
 * - Computes missing message hashes (using legacy v1 for historical consistency).
 * - Generates thread integrity hashes across ordered messages.
 * - Initializes audit trail with a 'migration_applied' record.
 * - Runs verification and reports the status of each conversation.
 */
async function migrateAll() {
  console.log('=== TMM Research Integrity Migration Tool ===');

  if (!isMongoDBConfigured()) {
    console.error('❌ MongoDB is not configured in .env. Nothing to migrate.');
    process.exit(1);
  }

  console.log(`Connecting to MongoDB Atlas (${config.mongodb.dbName})...`);
  await mongoose.connect(config.mongodb.uri, {
    dbName: config.mongodb.dbName,
    serverSelectionTimeoutMS: 10000,
  });
  console.log('✅ Connected to MongoDB Atlas.\n');

  const conversations = await Conversation.find();
  console.log(`Found ${conversations.length} conversation(s) to inspect.\n`);

  let migratedCount = 0;
  let alreadyValidCount = 0;

  for (const conv of conversations) {
    console.log(`Checking thread: ${conv.threadId} ("${conv.title}")`);

    // Safeguard: Never modify a finalized / frozen research conversation
    if (conv.isFrozen) {
      console.log(`  🔒 Thread is finalized/frozen. Skipping modifications to preserve immutable research record.`);
      const report = verifyConversationIntegrity(conv);
      console.log(`  Verification status: ${report.verificationStatus.toUpperCase()}`);
      console.log(`  Provenance note: ${report.provenanceNote}\n`);
      alreadyValidCount++;
      continue;
    }

    const messages = conv.messages || [];
    let modifiedMessages = false;

    // 1. Check message hashes
    for (const msg of messages) {
      if (!msg.contentHash) {
        msg.contentHash = computeLegacyMessageHash(msg.role, msg.content, msg.timestamp);
        msg.hashVersion = 'v1';
        modifiedMessages = true;
        console.log(`  - Populated missing hash for msg #${msg.sequenceNumber} (${msg.role}): ${msg.contentHash}`);
      }
    }

    // 2. Check thread integrity hash
    const computedHash = computeThreadIntegrityHash(
      conv.threadId,
      conv.systemInstructionHash,
      messages
    );

    let needsSave = modifiedMessages;

    if (!conv.integrityHash || conv.integrityHash !== computedHash || !conv.integritySignature) {
      const prev = conv.integrityHash;
      conv.integrityHash = computedHash;
      conv.integritySignature = generateIntegritySignature(computedHash);
      needsSave = true;

      const migrationAudit = createAuditEntry({
        eventType: 'migration_applied',
        details: 'Non-destructive migration: initialized thread integrity hash and audit trail.',
        previousIntegrityHash: prev,
        currentIntegrityHash: computedHash,
        actor: 'migration_script',
        metadata: {
          totalMessages: messages.length,
          legacyHashesPreserved: true,
        },
      });

      conv.auditTrail = [...(conv.auditTrail || []), migrationAudit];
      console.log(`  - Updated thread integrity hash -> ${computedHash}`);
    }

    if (needsSave) {
      if (modifiedMessages) conv.markModified('messages');
      conv.markModified('auditTrail');
      await conv.save();
      migratedCount++;
      console.log(`  ✅ Successfully updated thread metadata.`);
    } else {
      alreadyValidCount++;
      console.log(`  ✨ Thread already has valid integrity metadata.`);
    }

    // 3. Verification check
    const report = verifyConversationIntegrity(conv);
    console.log(`  Verification status: ${report.verificationStatus.toUpperCase()}`);
    console.log(`  Provenance note: ${report.provenanceNote}`);
    if (!report.isValid) {
      console.log(`  Anomalies:`, report.anomalies);
    }
    console.log('');
  }

  console.log('=== Migration Summary ===');
  console.log(`Total inspected: ${conversations.length}`);
  console.log(`Migrated / Updated: ${migratedCount}`);
  console.log(`Already valid: ${alreadyValidCount}`);
  console.log('All historical research records remain intact with zero alteration to content or timestamps.');

  await mongoose.disconnect();
}

migrateAll().catch(err => {
  console.error('Migration failed:', err);
  process.exit(1);
});

