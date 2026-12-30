export function cosineSimilarity(left, right) {
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length || left.length === 0) {
    return -1;
  }

  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;

  for (let index = 0; index < left.length; index += 1) {
    const a = left[index];
    const b = right[index];
    if (!Number.isFinite(a) || !Number.isFinite(b)) {
      return -1;
    }
    dot += a * b;
    leftNorm += a * a;
    rightNorm += b * b;
  }

  if (leftNorm === 0 || rightNorm === 0) {
    return 0;
  }

  return dot / Math.sqrt(leftNorm * rightNorm);
}

export function findBestMatch(embedding, products, threshold) {
  let best = null;

  for (const product of products) {
    const angles = Array.isArray(product.embeddings) ? product.embeddings : [];
    for (const angle of angles) {
      const similarity = cosineSimilarity(embedding, angle.embedding);
      if (!Number.isFinite(similarity)) {
        continue;
      }
      if (!best || similarity > best.similarity) {
        best = {
          product,
          embeddingId: angle.id,
          imagePath: angle.imagePath,
          similarity,
        };
      }
    }
  }

  if (!best || best.similarity < threshold) {
    return null;
  }

  return { ...best, confidence: Math.max(0, Math.min(1, best.similarity)) };
}

export class MatchStabilizer {
  constructor({ requiredMatches = 2, clearAfterMisses = 3 } = {}) {
    this.requiredMatches = Math.max(1, requiredMatches);
    this.clearAfterMisses = Math.max(1, clearAfterMisses);
    this.active = null;
    this.pendingId = null;
    this.pendingCount = 0;
    this.misses = 0;
  }

  reset() {
    this.active = null;
    this.pendingId = null;
    this.pendingCount = 0;
    this.misses = 0;
  }

  clearPending() {
    this.pendingId = null;
    this.pendingCount = 0;
    this.misses = 0;
  }

  update(candidate) {
    if (!candidate) {
      this.pendingId = null;
      this.pendingCount = 0;

      if (!this.active) {
        this.misses = 0;
        return {
          active: null,
          changed: false,
          status: 'idle',
          pendingId: null,
          pendingCount: 0,
        };
      }

      this.misses += 1;
      if (this.misses >= this.clearAfterMisses) {
        this.active = null;
        this.misses = 0;
        return {
          active: null,
          changed: true,
          status: 'idle',
          pendingId: null,
          pendingCount: 0,
        };
      }

      return {
        active: this.active,
        changed: false,
        status: 'holding',
        pendingId: null,
        pendingCount: 0,
      };
    }

    this.misses = 0;
    const candidateId = candidate.product.id;

    if (this.pendingId === candidateId) {
      this.pendingCount += 1;
    } else {
      this.pendingId = candidateId;
      this.pendingCount = 1;
    }

    if (this.pendingCount >= this.requiredMatches) {
      this.active = candidate;
      const confirmedId = this.pendingId;
      this.pendingId = null;
      this.pendingCount = 0;
      return {
        active: this.active,
        changed: true,
        status: 'locked',
        pendingId: confirmedId,
        pendingCount: this.requiredMatches,
      };
    }

    return {
      active: this.active,
      changed: false,
      status: this.active ? 'confirming' : 'pending',
      pendingId: this.pendingId,
      pendingCount: this.pendingCount,
    };
  }
}
