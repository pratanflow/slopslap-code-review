import {
  Injectable,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from "@nestjs/common";

/**
 * Keeps the worker process running until it is asked to shut down.
 *
 * Node exits when nothing is left waiting in the event loop. The worker has
 * no HTTP server, so without this provider it would exit right after startup.
 * Temporary: in M04 the BullMQ worker's Redis connection keeps the process
 * alive, and this provider is removed.
 */
@Injectable()
export class KeepAlive
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private timer: NodeJS.Timeout | undefined;

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => {}, 60000);
  }

  onApplicationShutdown(): void {
    clearInterval(this.timer);
  }
}
