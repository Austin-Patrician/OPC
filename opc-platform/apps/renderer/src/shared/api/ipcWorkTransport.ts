import type { CreateTaskInput, CreateTaskResult, WorkTask } from '@opc/shared/domain';
import type { WorkBridge } from '@opc/shared/ipc';
import type { WorkTransport } from './workTransport';

/**
 * Lazy IPC-backed work transport: subscribes to task events and loads the task
 * list ONLY while at least one UI consumer is subscribed, avoiding dead startup
 * queries and unbounded task retention when no task view is mounted.
 */
export class IpcWorkTransport implements WorkTransport {
  private tasks: readonly WorkTask[] = [];
  private readonly listeners = new Set<() => void>();
  private readonly unsubscribers: (() => void)[] = [];
  private connected = false;

  constructor(private readonly bridge: WorkBridge) {}

  private connect(): void {
    if (this.connected) return;
    this.connected = true;
    this.unsubscribers.push(
      this.bridge.onTaskChanged((task) => {
        const index = this.tasks.findIndex((item) => item.id === task.id);
        this.tasks =
          index === -1
            ? [task, ...this.tasks]
            : this.tasks.map((item) => (item.id === task.id ? task : item));
        this.emit();
      }),
    );
    void this.bridge.listTasks().then((tasks) => {
      if (!this.connected) return;
      this.tasks = tasks;
      this.emit();
    });
  }

  private disconnect(): void {
    if (!this.connected) return;
    this.connected = false;
    this.unsubscribers.forEach((off) => off());
    this.unsubscribers.length = 0;
    this.tasks = [];
  }

  getTasks = (): readonly WorkTask[] => this.tasks;

  getSubtasks = (taskId: string): Promise<readonly WorkTask[]> => this.bridge.subtasks(taskId);

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    if (this.listeners.size === 1) this.connect();
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) this.disconnect();
    };
  };

  createTask = async (input: CreateTaskInput): Promise<CreateTaskResult> => {
    const result = await this.bridge.createTask(input);
    if (result.ok) await this.bridge.runTask(result.task.id);
    return result;
  };

  runTask = async (taskId: string): Promise<void> => {
    await this.bridge.runTask(taskId);
  };

  dispose = (): void => {
    this.disconnect();
    this.listeners.clear();
  };

  private emit(): void {
    this.listeners.forEach((listener) => listener());
  }
}
