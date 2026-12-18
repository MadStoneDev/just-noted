// Who has the microphone's audio session (iOS): one owner at a time, Speak a
// note or a chat recording. Giving the sound back happens a moment after
// listening ends, so it first checks that nobody has taken the microphone
// meanwhile: a late release must never cut off someone else's recording.

export class AudioLease {
  private owner = 0;
  /** Take the microphone. Returns the claim to release (or check) it with. */
  acquire(): number {
    return ++this.owner;
  }
  holds(claim: number): boolean {
    return claim === this.owner;
  }
  /** Run `release` after `ms`, unless someone else has taken the microphone by then. */
  releaseLater(claim: number, release: () => void, ms: number): void {
    setTimeout(() => {
      if (this.holds(claim)) release();
    }, ms);
  }
}

export const micAudio = new AudioLease();
