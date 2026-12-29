import { StepRefusal } from './context';

const MAX_REJECTION_CHARS = 600;

/** A scene whose generated content the generator rejected, with the reason it logged. */
export class SceneContentRejection extends StepRefusal<'generation-failed'> {
  readonly rejection: string;

  constructor(title: string, rejection: string) {
    const reason = rejection.replace(/\s+/g, ' ').trim().slice(0, MAX_REJECTION_CHARS);
    super('generation-failed', `Failed to generate content: ${title} (${reason})`);
    this.rejection = reason;
  }
}
