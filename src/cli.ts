import { Command } from "commander";
import chalk from "chalk";
import { createHash } from "crypto";
import { createPackage, extractAll, getRawHeader } from "@electron/asar";
import fs from "fs";
import path from "path";
import { webcrack } from "webcrack";

const program = new Command();
const javascriptExtensions = new Set([".js", ".cjs", ".mjs", ".jsx"]);

function isExistingFile(filePath: string): boolean {
    return fs.existsSync(filePath) && fs.statSync(filePath).isFile();
}

function isExistingDirectory(directoryPath: string): boolean {
    return fs.existsSync(directoryPath) && fs.statSync(directoryPath).isDirectory();
}

function reportError(message: string): void {
    console.error(chalk.red(message));
    process.exitCode = 1;
}

function findAppAsar(appPath: string): string | undefined {
    const resolvedPath = path.resolve(appPath);

    if (isExistingFile(resolvedPath)) {
        if (path.basename(resolvedPath).toLowerCase() === "app.asar") {
            return resolvedPath;
        }

        const executableResourcesPath = path.join(path.dirname(resolvedPath), "resources", "app.asar");
        if (isExistingFile(executableResourcesPath)) {
            return executableResourcesPath;
        }
    }

    let currentPath = isExistingDirectory(resolvedPath)
        ? resolvedPath
        : path.dirname(resolvedPath);

    while (true) {
        const appAsarPath = path.join(currentPath, "resources", "app.asar");
        if (isExistingFile(appAsarPath)) {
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

function findJavaScriptFiles(directory: string): string[] {
    return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
        const entryPath = path.join(directory, entry.name);
        if (entry.isDirectory()) {
            return findJavaScriptFiles(entryPath);
        }
        if (entry.isFile() && javascriptExtensions.has(path.extname(entry.name).toLowerCase())) {
            return [entryPath];
        }
        return [];
    });
}

async function runWebcrack(directory: string): Promise<{ processedCount: number; outputDirectory: string }> {
    const extractionDirectory = path.resolve(directory);
    const outputDirectory = path.join(
        path.dirname(extractionDirectory),
        `${path.basename(extractionDirectory) || "app"}-webcrack`
    );
    const javascriptFiles = findJavaScriptFiles(extractionDirectory);

    for (const filePath of javascriptFiles) {
        const source = fs.readFileSync(filePath, "utf8");
        const relativeFilePath = path.relative(extractionDirectory, filePath);
        const fileOutputDirectory = path.join(outputDirectory, relativeFilePath);

        try {
            const result = await webcrack(source, {
                deobfuscate: true,
                unminify: true,
                unpack: true,
                jsx: true
            });
            await result.save(fileOutputDirectory);
        } catch (error) {
            throw new Error(`Webcrack failed for ${filePath}: ${String(error)}`);
        }
        console.log(chalk.green(`Webcrack output for ${filePath}: ${fileOutputDirectory}`));
    }
    return { processedCount: javascriptFiles.length, outputDirectory };
}

async function processWithWebcrack(directory: string, failureMessage: string): Promise<void> {
    try {
        const { processedCount, outputDirectory } = await runWebcrack(directory);
        if (processedCount === 0) {
            console.log(chalk.yellow(`No JavaScript files found in ${directory}`));
        } else {
            console.log(chalk.green(`Webcrack processed ${processedCount} JavaScript file(s) into ${outputDirectory}`));
        }
    } catch (error) {
        reportError(`${failureMessage}: ${String(error)}`);
    }
}

program
    .name("electron-patcher")
    .description("Patch Electron app integrity checks and make changes to JS code.")
    .version("1.0.2");

const extractCommand = program
    .command("extract")
    .description("Extract the app code from the Electron app.")
    .argument("<appPath>", "Path to the Electron app.")
    .argument("[outputPath]", "Directory to extract app code into.")
    .option("--webcrack", "Run Webcrack on extracted JavaScript files.")
    .action(async (appPath: string, outputPath?: string) => {
        const appAsarPath = findAppAsar(appPath);
        if (!appAsarPath) {
            reportError(`Could not find app.asar for: ${appPath}`);
            return;
        }

        const resolvedOutputPath = outputPath
            ? path.resolve(outputPath)
            : path.join(path.dirname(appAsarPath), "app");
        try {
            extractAll(appAsarPath, resolvedOutputPath);
            console.log(chalk.green(`Extracted ${appAsarPath} to ${resolvedOutputPath}`));
        } catch (error) {
            reportError(`Failed to extract app.asar: ${String(error)}`);
            return;
        }

        if (extractCommand.opts<{ webcrack?: boolean }>().webcrack) {
            await processWithWebcrack(resolvedOutputPath, "Failed to process extracted JavaScript with Webcrack");
        }
    });

program
    .command("webcrack")
    .description("Run Webcrack on JavaScript files in an extracted app directory.")
    .argument("<appPath>", "Path to the extracted app directory.")
    .action(async (appPath: string) => {
        const resolvedDirectory = path.resolve(appPath);
        if (!isExistingDirectory(resolvedDirectory)) {
            reportError(`App directory must be an existing directory: ${appPath}`);
            return;
        }

        await processWithWebcrack(resolvedDirectory, "Failed to process app JavaScript with Webcrack");
    });

program
    .command("patch")
    .description("Patch the Electron app or update its ASAR integrity hash.")
    .argument("<appPath>", "Path to the Electron app.")
    .argument("[patchPath]", "Path to the extracted app code; omit to only update the integrity hash.")
    .action(async (appPath: string, patchPath?: string) => {
        const executablePath = path.resolve(appPath);
        if (!isExistingFile(executablePath) || path.extname(executablePath).toLowerCase() !== ".exe") {
            reportError(`Executable path must target a specific Electron executable: ${appPath}`);
            return;
        }

        const appAsarPath = findAppAsar(appPath);
        if (!appAsarPath) {
            reportError(`Could not find app.asar for: ${appPath}`);
            return;
        }

        const resolvedPatchPath = patchPath ? path.resolve(patchPath) : undefined;
        if (resolvedPatchPath && !isExistingDirectory(resolvedPatchPath)) {
            reportError(`Patch path must be an existing directory: ${patchPath}`);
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
            reportError(`Failed to pack app.asar or update executable integrity: ${String(error)}`);
        }
    });


program.parse();