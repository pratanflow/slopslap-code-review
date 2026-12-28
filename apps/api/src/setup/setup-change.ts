import { Injectable } from '@nestjs/common';

/** Tells the process that the GitHub App was connected or removed, so that the API must start with other settings. */
@Injectable()
export class SetupChange {
  private report!: () => void;
  readonly happened = new Promise<void>((resolve) => {
    this.report = resolve;
  });

  announce(): void {
    this.report();
  }
}
