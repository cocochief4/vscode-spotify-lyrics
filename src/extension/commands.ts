import {
  commands,
  ConfigurationTarget,
  workspace,
  window,
  type ExtensionContext
} from 'vscode';
import { COMMANDS, CONFIG, SYNC } from '../constants';
import { AuthService } from '../domains/auth/auth.service';

interface Command {
  command: (typeof COMMANDS)[keyof typeof COMMANDS];
  handler: () => void | Promise<void>;
}

export const registerCommands = (context: ExtensionContext) => {
  const authService = AuthService.getInstance(context);

  const commmands: Command[] = [
    {
      command: COMMANDS.LOGIN,
      handler: () => authService.login()
    },
    {
      command: COMMANDS.SYNC_EARLIER,
      handler: () => adjustSyncOffset(SYNC.OFFSET_STEP_MS)
    },
    {
      command: COMMANDS.SYNC_LATER,
      handler: () => adjustSyncOffset(-SYNC.OFFSET_STEP_MS)
    },
    {
      command: COMMANDS.SYNC_RESET,
      handler: () => setSyncOffset(0)
    }
    // TODO: add logout as a command
  ];

  commmands.forEach(({ command, handler }) => {
    const disposable = commands.registerCommand(command, handler);
    context.subscriptions.push(disposable);
  });
};

export const getSyncOffset = (): number =>
  workspace
    .getConfiguration(CONFIG.SECTION)
    .get<number>(CONFIG.SYNC_OFFSET_MS, 0);

const setSyncOffset = async (value: number) => {
  const clamped = Math.max(-5000, Math.min(5000, Math.round(value)));
  await workspace
    .getConfiguration(CONFIG.SECTION)
    .update(CONFIG.SYNC_OFFSET_MS, clamped, ConfigurationTarget.Global);
  window.setStatusBarMessage(
    `Spotify Lyrics: sync offset ${clamped > 0 ? '+' : ''}${clamped}ms`,
    2000
  );
};

const adjustSyncOffset = (delta: number) =>
  setSyncOffset(getSyncOffset() + delta);
