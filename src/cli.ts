import { Command } from "commander";
import chalk from "chalk";
import { createHash } from "crypto";
import { createPackage, extractAll, getRawHeader } from "@electron/asar";
import fs from "fs";
import path from "path";

const program = new Command();

function findAppAsar(appPath: string): string | undefined {
    const resolvedPath = path.resolve(appPath);

    if (fs.existsSync(resolvedPath) && fs.statSync(resolvedPath).isFile()) {
        if (path.basename(resolvedPath).toLowerCase() === "app.asar") {
            return resolvedPath;
        }

        const executableResourcesPath = path.join(path.dirname(resolvedPath), "resources", "app.asar");
        if (fs.existsSync(executableResourcesPath)) {
            return executableResourcesPath;
        }
    }

    let currentPath = fs.existsSync(resolvedPath) && fs.statSync(resolvedPath).isDirectory()
        ? resolvedPath
        : path.dirname(resolvedPath);

    while (true) {
        const appAsarPath = path.join(currentPath, "resources", "app.asar");
        if (fs.existsSync(appAsarPath)) {
            return appAsarPath;
        }

        const parentPath = path.dirname(currentPath);
        if (parentPath === currentPath) {
            return undefined;
        }
        currentPath = parentPath;
    }
}

function updateExecutableIntegrity(executablePath: string, asarHash: string): boolean {
    const executableBytes = fs.readFileSync(executablePath);
    const executableText = executableBytes.toString("latin1");
    const integrityPattern = /("file"\s*:\s*"resources\\+app\.asar"\s*,\s*"alg"\s*:\s*"SHA256"\s*,\s*"value"\s*:\s*")([a-fA-F0-9]{64})(")/;
    const integrityMatch = executableText.match(integrityPattern);

    if (!integrityMatch) {
        return false;
    }

    const updatedExecutable = executableText.replace(integrityPattern, `$1${asarHash}$3`);
    fs.writeFileSync(executablePath, Buffer.from(updatedExecutable, "latin1"));

    const verificationText = fs.readFileSync(executablePath).toString("latin1");
    const verificationMatch = verificationText.match(integrityPattern);
    if (!verificationMatch || verificationMatch[2] !== asarHash) {
        throw new Error(`Failed to verify the updated integrity hash in ${executablePath}`);
    }

    return true;
}

program
    .name("electron-patcher")
    .description("Patch Electron app integrity checks and make changes to JS code.")
    .version("1.0.1");

program
    .command("extract")
    .description("Extract the app code from the Electron app.")
    .argument("<appPath>", "Path to the Electron app.")
    .argument("[outputPath]", "Directory to extract app code into.")
    .action((appPath: string, outputPath?: string) => {
        const appAsarPath = findAppAsar(appPath);
        if (!appAsarPath) {
            console.error(chalk.red(`Could not find app.asar for: ${appPath}`));
            process.exitCode = 1;
            return;
        }

        const resolvedOutputPath = outputPath
            ? path.resolve(outputPath)
            : path.join(path.dirname(appAsarPath), "app");
        try {
            extractAll(appAsarPath, resolvedOutputPath);
            console.log(chalk.green(`Extracted ${appAsarPath} to ${resolvedOutputPath}`));
        } catch (error) {
            console.error(chalk.red(`Failed to extract app.asar: ${String(error)}`));
            process.exitCode = 1;
        }
    });

program
    .command("patch")
    .description("Patch the Electron app or update its ASAR integrity hash.")
    .argument("<appPath>", "Path to the Electron app.")
    .argument("[patchPath]", "Path to the extracted app code; omit to only update the integrity hash.")
    .action(async (appPath: string, patchPath?: string) => {
        const executablePath = path.resolve(appPath);
        if (!fs.existsSync(executablePath) || !fs.statSync(executablePath).isFile() || path.extname(executablePath).toLowerCase() !== ".exe") {
            console.error(chalk.red(`Executable path must target a specific Electron executable: ${appPath}`));
            process.exitCode = 1;
            return;
        }

        const appAsarPath = findAppAsar(appPath);
        if (!appAsarPath) {
            console.error(chalk.red(`Could not find app.asar for: ${appPath}`));
            process.exitCode = 1;
            return;
        }

        const resolvedPatchPath = patchPath ? path.resolve(patchPath) : undefined;
        if (resolvedPatchPath && (!fs.existsSync(resolvedPatchPath) || !fs.statSync(resolvedPatchPath).isDirectory())) {
            console.error(chalk.red(`Patch path must be an existing directory: ${patchPath}`));
            process.exitCode = 1;
            return;
        }

        try {
            if (resolvedPatchPath) {
                await createPackage(resolvedPatchPath, appAsarPath);
                console.log(chalk.green(`Packed ${resolvedPatchPath} to ${appAsarPath}`));
            }

            const asarHeader = getRawHeader(appAsarPath);
            const asarHash = createHash("sha256").update(asarHeader.headerString).digest("hex");
            if (!updateExecutableIntegrity(executablePath, asarHash)) {
                throw new Error(`Could not find the app.asar SHA256 integrity value in ${executablePath}`);
            }

            console.log(chalk.green(`Updated app.asar integrity hash in ${executablePath}`));
            console.log(chalk.green(`ASAR SHA256: ${asarHash}`));
        } catch (error) {
            console.error(chalk.red(`Failed to pack app.asar or update executable integrity: ${String(error)}`));
            process.exitCode = 1;
        }
    });


program.parse();