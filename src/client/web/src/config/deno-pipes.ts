// Deno's node:fs refuses the pipes of a child process, and SvelteKit talks to TypeScript 7 through them.
// Reopening the pipe by its number works. Every Vite config loads this, so SvelteKit's build workers get it
// too. Delete it when https://github.com/oxc-project/tsrs/issues/1436 is solved.
type Io = (fd: number, ...rest: unknown[]) => number;
type Fs = {
	readSync: Io;
	writeSync: Io;
	openSync(path: string, flag: string): number;
	closeSync(fd: number): void;
	reopensPipes?: true;
};
declare const process: { getBuiltinModule(id: "node:fs"): Fs };
const fs = process.getBuiltinModule("node:fs");

const reopening =
	(original: Io, flag: "r" | "w"): Io =>
	(fd, ...rest) => {
		try {
			return original(fd, ...rest);
		} catch (error) {
			if ((error as { code?: string }).code !== "EBADF") throw error;
			const pipe = fs.openSync(`/dev/fd/${fd}`, flag);
			try {
				return original(pipe, ...rest);
			} finally {
				fs.closeSync(pipe);
			}
		}
	};

// Vite can load a config more than once in a process: patch only once.
if ("Deno" in globalThis && !fs.reopensPipes) {
	fs.readSync = reopening(fs.readSync, "r");
	fs.writeSync = reopening(fs.writeSync, "w");
	fs.reopensPipes = true;
}
