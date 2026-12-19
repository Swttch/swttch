import org.gradle.language.jvm.tasks.ProcessResources

buildscript {
    repositories {
        mavenCentral()
    }
    dependencies {
        classpath("org.commonmark:commonmark:0.24.0")
    }
}

plugins {
    id("org.jetbrains.kotlin.jvm") version "2.3.21"
    id("org.jetbrains.intellij.platform") version "2.10.4"
    id("org.jetbrains.kotlin.plugin.serialization") version "2.3.21"
    id("org.jetbrains.kotlinx.kover") version "0.9.1"
}

group = "com.github.yhk1038"
version = providers.gradleProperty("pluginVersion").get()

// ─── pnpm launcher ─────────────────────────────────────────────────────────
// On Windows, Java starts a bare command name only as an .exe. pnpm installed
// with npm or corepack is a pnpm.cmd shim with no pnpm.exe, so go through cmd,
// which finds both. macOS and Linux run pnpm directly, as before.
val pnpm: List<String> =
    if (System.getProperty("os.name").startsWith("Windows")) listOf("cmd", "/c", "pnpm") else listOf("pnpm")

// ─── Build-time .env injection (mirrors scripts/build.sh) ────────────────────
// The backend bundle (esbuild) bakes secrets from the root .env in at build
// time. scripts/build.sh loads the .env and exports the keys when IT is the
// entry point, but gradle's buildNodeBackend invokes esbuild directly and would
// otherwise bypass that loading — shipping a backend.mjs with empty secrets
// (e.g. the Rybbit telemetry key). So we replicate the same .env resolution
// here and inject the keys (plus the BUILD_INJECT_KEYS list esbuild reads).
fun loadBuildEnv(baseDir: File): Map<String, String> {
    // build.sh exports BUILD_ENV (dist→production, run-ide→staging, else
    // development) and it is inherited here. Plugin artifacts default to
    // production when gradle runs standalone (the plain .env is the fallback).
    val buildEnv = System.getenv("BUILD_ENV")?.takeIf { it.isNotBlank() } ?: "production"
    val result = LinkedHashMap<String, String>()
    // Environment-specific file first, then plain .env fallback (first wins).
    listOf(File(baseDir, ".env.$buildEnv"), File(baseDir, ".env")).forEach { file ->
        if (!file.isFile) return@forEach
        file.readLines().forEach line@{ raw ->
            var line = raw.trimStart()
            if (line.startsWith("export ")) line = line.removePrefix("export ")
            if (line.isBlank() || line.startsWith("#")) return@line
            val eq = line.indexOf('=')
            if (eq < 0) return@line
            val key = line.substring(0, eq).trimEnd()
            // Build-time injection is opt-in via a leading underscore (mirrors
            // scripts/build.sh). Only `_FOO` keys are baked into the bundle;
            // plain keys stay runtime-only.
            if (!key.startsWith("_")) return@line
            var value = line.substring(eq + 1)
            // Strip one layer of surrounding single or double quotes.
            if (value.length >= 2 &&
                ((value.startsWith("\"") && value.endsWith("\"")) ||
                    (value.startsWith("'") && value.endsWith("'")))) {
                value = value.substring(1, value.length - 1)
            }
            result.putIfAbsent(key, value)
        }
    }
    return result
}

repositories {
    mavenCentral()
    intellijPlatform {
        defaultRepositories()
        // EAP / nightly builds (262.* and beyond) live in the snapshots repo, not
        // the release repo defaultRepositories() configures. Without this the
        // verifyPlugin task can't resolve EAP IDE artifacts. Needed for #50.
        snapshots()
    }
}

dependencies {
    intellijPlatform {
        val platformVersion = providers.gradleProperty("platformVersion").getOrElse("2025.3.2")
        // PLATFORM_TYPE switches the sandbox IDE for runIde. Defaults to IntelliJ
        // IDEA Community; set PLATFORM_TYPE=RD to launch a Rider sandbox instead
        // (used to manually reproduce Marketplace review #140014 / #50).
        val platformType = providers.environmentVariable("PLATFORM_TYPE").getOrElse("IC")

        when (platformType) {
            "RD" -> create("RD", platformVersion, useInstaller = false)
            // IU with useInstaller=false resolves EAP/snapshot coordinates
            // (e.g. 263.6800.24-EAP-SNAPSHOT) from the snapshots repo, reusing
            // the artifact the Plugin Verifier already cached — no re-download.
            // RUN_IDE_INSTALLER=true fetches the real distribution instead of the
            // Maven snapshot. The snapshot the Verifier caches ships `app-backend.jar`
            // without `app-client.jar`, so it has no JCEF/UI classes and cannot
            // compile or launch a sandbox — fine for binary checks, useless for runIde.
            "IU" -> create(
                "IU",
                platformVersion,
                useInstaller = providers.environmentVariable("RUN_IDE_INSTALLER")
                    .map { it == "true" }.getOrElse(false),
            )
            else -> intellijIdea(platformVersion)
        }
        // `useInstaller = false` resolves the archive the Plugin Verifier caches,
        // and that archive ships without a bundled JBR. JCEF (`org.cef.*`) lives
        // inside the JBR, so without this the Kotlin compile of
        // WebViewKeyboardHandler fails on an unresolved `CefBrowser` and runIde
        // never starts on an EAP build. Pulling the runtime separately restores
        // both. Harmless for installer-based IDEs, which already bundle one.
        jetbrainsRuntime()
        bundledPlugin("org.jetbrains.plugins.terminal")
        // 2026.2 moved JCEF out of the platform core into a bundled plugin:
        // `com.intellij.ui.jcef.*` and `org.cef.*` now live under
        // plugins/jcef-plugin/lib/modules/ instead of lib/app-client.jar. Without
        // this the whole webview layer (ClaudeCodeBrowserService, ClaudeCodePanel,
        // WebViewKeyboardHandler) fails to compile against 262.* with 132
        // unresolved references.
        //
        // Declared only for 262+: on older platforms no such plugin exists and
        // asking for it fails resolution outright ("Could not find bundled plugin
        // with ID"), which would break the default 2024.2 build.
        // platformVersion comes in two shapes: a marketing version ("2024.2",
        // "2026.2") or a build number ("262.9437.22"). Normalise both to the
        // branch number the IDE actually uses — 2026.2 → 262 — so the comparison
        // means the same thing either way.
        val platformBranch = platformVersion.substringBefore('.').toIntOrNull()?.let { head ->
            if (head >= 2000) {
                val minor = platformVersion.substringAfter('.', "").substringBefore('.')
                minor.toIntOrNull()?.let { (head % 100) * 10 + it }
            } else {
                head
            }
        }
        if (platformBranch != null && platformBranch >= 262) {
            bundledPlugin("com.intellij.modules.jcef")
        }
    }

    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.6.3")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-core:1.8.1")

    testImplementation("org.junit.jupiter:junit-jupiter:5.10.2")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

kotlin {
    jvmToolchain(21)
    // Kotlin 2.2+ changed default-method ABI: implementing classes get bridge methods
    // that Plugin Verifier flags as "overrides of deprecated/internal API" even when
    // the source has no override. Compile interface default methods as standard JVM
    // default methods instead, so implementing classes do not carry the bridge bytecode.
    // (v0.16.0 with Kotlin 2.1.0 had zero warnings on every IDE; this restores that.)
    compilerOptions {
        freeCompilerArgs.add("-Xjvm-default=all")
    }
}

kover {
    reports {
        total {
            xml { onCheck = false }
            html { onCheck = false }
        }
    }
}

intellijPlatform {
    pluginConfiguration {
        id = "com.github.yhk1038.claude-code-gui"
        name = providers.gradleProperty("pluginName")
        version = project.version.toString()
        description = providers.provider {
            // 마켓플레이스 전용 소개 문서(영어 원본)를 그대로 HTML로 변환.
            // 언어별 번역본은 같은 폴더(docs/marketplaces/jetbrains/<lang>.md)에 있고,
            // 본문 상단의 언어 링크 줄에서 GitHub 절대 URL로 이동한다.
            val markdown = file("docs/marketplaces/jetbrains/en.md").readText()

            // Markdown → HTML 변환
            val parser = org.commonmark.parser.Parser.builder().build()
            val renderer = org.commonmark.renderer.html.HtmlRenderer.builder().build()
            val document = parser.parse(markdown)
            renderer.render(document)
        }.get()
        vendor {
            name = "Swttch"
            email = "yhkks1038@gmail.com"
            url = "https://github.com/Swttch"
        }
        ideaVersion {
            sinceBuild = "242"
            // Open-ended until-build: forward-compatible with all future IntelliJ
            // Platform releases. Verified against the upper-bound IDE (currently IDEA 2026.3
            // EAP, 263) via the verifyPlugin matrix below (#50, #53).
            untilBuild = provider { null }
        }
        changeNotes = """
            <h3>0.39.5 - Fix for bash processes piling up and using too much CPU</h3>
            <ul>
                <li>Fix bash processes piling up and using too much CPU (#835, reported by @SlavaBiarstan)</li>
                <li>Add a setting to automatically copy text you highlight in the chat (#837, reported by @johne2310)</li>
                <li>Fix Claude's thinking being shown like an answer in the Normal view (#838, reported by @codetothepoint)</li>
                <li>Fix the chat tab taking keyboard focus after splitting the editor (#818 by @LWS-CSDN)</li>
                <li>Fix tables breaking when Claude thinks in the middle of writing one (#836, reported by @tianguanlong)</li>
                <li>Fix the Other input on question cards disappearing when pressing Space (#821, reported by @unlocomqx)</li>
            </ul>
            <h3>0.39.4 - Separate logins per project, and bug fixes</h3>
            <ul>
                <li>Add keeping the Claude login of each project separate (#815, reported by @zergw)</li>
                <li>Fix the chat hanging when an MCP server asks for input (#812, reported by @johne2310)</li>
                <li>Fix messages returned by session start hooks not being shown (#813, reported by @TiSiE)</li>
                <li>Fix browser paste not working on a Remote Development host (#811, reported by @zzolta)</li>
                <li>Fix webview debug logs being written to idea.log at INFO and growing it (#814, reported by @EndiButler)</li>
            </ul>
            <h3>0.39.3 - A Claude account and chat location per project, and bug fixes</h3>
            <ul>
                <li>Add pinning a separate Claude account to each project (#804, reported by @zergw)</li>
                <li>Add setting where the chat opens (sidebar or panel) per project (#800, reported by @deniskrizanovic)</li>
                <li>Fix change blocks being hard to read on a dark background in light themes (#807, reported by @TiSiE)</li>
                <li>Fix wrong line numbers being sent for a selection when code is folded (#809, reported by @zergw)</li>
            </ul>
            <h3>0.39.2 - Visualizations in chat, native file pickers, and bug fixes</h3>
            <ul>
                <li>Add Claude drawing visualizations such as charts, diagrams, and question forms inside its answers (#790)</li>
                <li>Change file pickers to use the OS native file picker instead of the IDE file picker (#797)</li>
                <li>Add changing the next-model shortcut in Settings &gt; Model (#799, reported by @VijitCoder)</li>
                <li>Fix the Developer Tools button freezing every web view in the IDE, including the chat, on some Windows IDEs (#792, reported by @ShiningPluto)</li>
                <li>Fix the order of the /compact command and the compact divider when reopening a conversation (#791, reported by @ShiningPluto)</li>
                <li>Fix the copy button, fork button, and time under slash commands disappearing when reopening a conversation in the classic view (#791, reported by @ShiningPluto)</li>
                <li>Fix the compact divider to show how many tokens the compaction saved, and remove the Compacted result line (#791)</li>
                <li>Fix HTTP 400 errors when calling a model through a gateway (#795, reported by @Delta-R)</li>
                <li>Fix pasting files copied from WeChat (#798, reported by @Kbfox)</li>
            </ul>
            <h3>0.39.1 - Next message suggestions, custom commit message instructions, and various bug fixes</h3>
            <ul>
                <li>Add allowing a tool in a project from the permission card, and viewing and deleting allowed tools in Settings (#780, reported by @stlv-k)</li>
                <li>Add settings for additional commit message instructions, following CLAUDE.md, and a shortcut (#787, reported by @lisaak1)</li>
                <li>Add Claude's suggestion for your next message to the message box (#788)</li>
                <li>Keep the view mode you switch to on screen for each conversation (#780)</li>
                <li>Reduce jumps and blank screens when scrolling long conversations, especially on iPhone (#776, #786 by @TobbeLino)</li>
                <li>Fix idle and covered chat tabs continuing to use CPU (#781, reported by @EndiButler)</li>
                <li>Fix empty subagent transcripts on Windows and in forked conversations, and improve subagent progress display (#784)</li>
            </ul>
            <h3>0.39.0 - New chat input UI and a fix for long chats freezing</h3>
            <ul>
                <li>Add a new chat input UI to the next-gen view modes (#778)</li>
                <li>Add the effort level next to the model name in the new chat input (#778, reported by @zergw)</li>
                <li>Fix the chat freezing when selecting text in long conversations (#775, reported by @Zach0126)</li>
            </ul>
                """.trimIndent()
    }
    publishing {
        token = providers.environmentVariable("PUBLISH_TOKEN")
    }
    pluginVerification {
        ides {
            // Lower bound: matches our platformVersion (2024.2) / sinceBuild=242.
            // Deprecations accumulate, so the upper-bound IU EAP below subsumes
            // intermediate release lines (e.g. 2024.3) for forward-compat checks.
            ide("IC", "2024.2.6")
            // Upper bound: 2026.3 (the 263 line), forward-compat before we drop untilBuild (#50).
            // 262 was the upper bound until the Marketplace's own verifier flagged
            // FileEditorManager.requestOpenFile(VirtualFile) as missing on 263 — a line this
            // gate never ran. The upper-bound IDE must therefore track the newest line.
            // Pinned to the release now that 2026.3 is out. The EAP builds it replaced
            // ("263.6800.24", and "262.8117.19-EAP-SNAPSHOT" before it) could not stay: an EAP
            // build can be withdrawn by JetBrains (the 262 pin went 404 during the v0.33.1
            // release), and it expires, after which the IDE refuses to start and the sandbox
            // check on that build cannot be run.
            ide("IU", "2026.3")
        }
    }
}

tasks {
    wrapper {
        gradleVersion = "8.13"
    }

    test {
        useJUnitPlatform()
    }

    // Enable dev mode for runIde (uses Vite dev server if available)
    // Can be disabled via: CLAUDE_DEV_MODE=false ./gradlew runIde
    // Simulate JCEF-unavailable runtime via: CLAUDE_SIMULATE_NO_JCEF=true ./gradlew runIde
    named<org.jetbrains.intellij.platform.gradle.tasks.RunIdeTask>("runIde") {
        jvmArgumentProviders += CommandLineArgumentProvider {
            listOf(
                "-Dclaude.dev.mode=${System.getenv("CLAUDE_DEV_MODE") ?: "true"}",
                "-Dclaude.simulate.no.jcef=${System.getenv("CLAUDE_SIMULATE_NO_JCEF") ?: "false"}",
                // Pin the project root so NodeProcessManager.findPluginProjectRoot() can
                // resolve webview/dist directly instead of falling back to the JAR-extracted
                // temp directory (which serves stale assets after a wv-build).
                "-Dplugin.project.root=${projectDir.absolutePath}",
                // Disable IDE's dynamic plugin reload in the sandbox. Every runIde
                // re-runs prepareSandbox which bumps plugin jar mtimes; the IDE then
                // tries to unload+reload the plugin mid-session and silently fails
                // ("Failed to unload modified plugins" notification → plugin disappears
                // from the sidebar). The plugin already loaded fresh at boot, so the
                // mid-session reload is pure cost.
                "-Didea.auto.reload.plugins=false"
            )
        }
    }

    // Node.js 빌드 통합 태스크

    // package.json 버전을 pluginVersion으로 동기화
    register("syncVersions") {
        description = "Sync package.json versions with pluginVersion from gradle.properties"
        val pluginVer = providers.gradleProperty("pluginVersion").get()
        doLast {
            val versionPattern = Regex(""""version"\s*:\s*"[^"]+"""")
            val replacement = """"version": "$pluginVer""""
            listOf(file("webview/package.json"), file("backend/package.json")).forEach { pkgFile ->
                val original = pkgFile.readText()
                val updated = versionPattern.replaceFirst(original, replacement)
                if (original != updated) {
                    pkgFile.writeText(updated)
                    println("[syncVersions] Updated ${pkgFile.path} version → $pluginVer")
                } else {
                    println("[syncVersions] ${pkgFile.path} already at $pluginVer")
                }
            }
        }
    }

    register<Exec>("pnpmInstallWebview") {
        description = "Install webview npm dependencies via pnpm"
        dependsOn("syncVersions")
        workingDir = file("webview")
        // CI=true lets pnpm recreate node_modules non-interactively when the
        // resolved pnpm version differs from how the modules were last installed
        // (the pinned packageManager field forces a specific version). Without
        // it, the install aborts under Gradle with ERR_PNPM_ABORTED_REMOVE_MODULES_DIR_NO_TTY.
        environment("CI", "true")
        commandLine(pnpm + listOf("install", "--frozen-lockfile"))
        inputs.files(file("webview/package.json"), file("webview/pnpm-lock.yaml"))
        outputs.dir(file("webview/node_modules"))
    }

    register<Exec>("pnpmInstallBackend") {
        description = "Install backend npm dependencies via pnpm"
        dependsOn("syncVersions")
        workingDir = file("backend")
        environment("CI", "true")
        commandLine(pnpm + listOf("install"))
        inputs.files(fileTree("backend").include("package.json"))
        outputs.dir(file("backend/node_modules"))
    }

    register<Exec>("buildWebviewFrontend") {
        description = "Build the WebView frontend (Vite)"
        dependsOn("pnpmInstallWebview")
        workingDir = file("webview")
        commandLine(pnpm + listOf("run", "build"))
        inputs.dir(file("webview/src"))
        inputs.files(file("webview/package.json"), file("webview/vite.config.ts"))
        outputs.dir(file("webview/dist"))
    }

    named("buildWebviewFrontend") {
        val pluginVer = providers.gradleProperty("pluginVersion").get()
        doLast {
            val buildVersionFile = file("webview/dist/.build-version")
            buildVersionFile.parentFile.mkdirs()
            buildVersionFile.writeText(pluginVer)
            println("[buildWebviewFrontend] Wrote webview/dist/.build-version → $pluginVer")
        }
    }

    register<Exec>("buildNodeBackend") {
        description = "Build the Node.js backend bundle (esbuild)"
        dependsOn("pnpmInstallBackend")
        workingDir = file("backend")
        // Inject root-.env secrets so esbuild bakes them into the bundle even when
        // gradle (not scripts/build.sh) is the entry point. Without this the
        // marketplace plugin zip's backend.mjs ships empty secrets. See loadBuildEnv.
        val injectedEnv = loadBuildEnv(rootDir)
        injectedEnv.forEach { (k, v) -> environment(k, v) }
        environment("BUILD_INJECT_KEYS", injectedEnv.keys.joinToString(" "))
        commandLine(pnpm + listOf("run", "build"))
        inputs.dir(file("backend/src"))
        inputs.files(file("backend/esbuild.mjs"), file("backend/package.json"))
        // A .env change must invalidate the bundle, otherwise a key change is
        // silently skipped as up-to-date. BUILD_ENV selects which file is read.
        inputs.property("buildEnv", System.getenv("BUILD_ENV") ?: "production")
        inputs.files(
            files(".env", ".env.production", ".env.staging", ".env.development")
                .filter { it.isFile }
        )
        outputs.file(file("backend/dist/backend.mjs"))
    }

    named("buildNodeBackend") {
        val pluginVer = providers.gradleProperty("pluginVersion").get()
        doLast {
            val buildVersionFile = file("backend/dist/.build-version")
            buildVersionFile.parentFile.mkdirs()
            buildVersionFile.writeText(pluginVer)
            println("[buildNodeBackend] Wrote backend/dist/.build-version → $pluginVer")
        }
    }

    register("verifyBuildVersions") {
        description = "Verify that webview and backend dist artifacts match pluginVersion"
        dependsOn("syncWebviewResources")
        val pluginVer = providers.gradleProperty("pluginVersion").get()
        doLast {
            val artifacts = mapOf(
                "webview/dist/.build-version" to file("webview/dist/.build-version"),
                "backend/dist/.build-version" to file("backend/dist/.build-version")
            )
            val mismatches = mutableListOf<String>()
            artifacts.forEach { (label, versionFile) ->
                if (!versionFile.exists()) {
                    mismatches += "$label: 파일 없음 (빌드가 실행되지 않았을 수 있습니다)"
                } else {
                    val actual = versionFile.readText().trim()
                    if (actual != pluginVer) {
                        mismatches += "$label: 기대=$pluginVer, 실제=$actual"
                    }
                }
            }
            if (mismatches.isNotEmpty()) {
                throw GradleException(
                    """
                    [verifyBuildVersions] 버전 불일치 감지:
                    ${mismatches.joinToString("\n    ")}

                    clear-cache 후 재빌드하세요:
                      ./gradlew clean && ./gradlew build
                    """.trimIndent()
                )
            }
            println("[verifyBuildVersions] 모든 아티팩트 버전 일치: $pluginVer")
        }
    }

    register("syncWebviewResources") {
        description = "Sync built webview/backend artifacts into src/main/resources"
        dependsOn("buildWebviewFrontend", "buildNodeBackend")
        inputs.dir(file("webview/dist"))
        inputs.file(file("backend/dist/backend.mjs"))
        inputs.file(file("backend/dist/win-job-wrapper.ps1"))
        inputs.file(file("backend/dist/win-bash-env.sh"))
        inputs.dir(file("backend/dist/vendor"))
        outputs.dir(file("src/main/resources/webview"))
        outputs.file(file("src/main/resources/backend/backend.mjs"))
        outputs.file(file("src/main/resources/backend/win-job-wrapper.ps1"))
        outputs.file(file("src/main/resources/backend/win-bash-env.sh"))
        outputs.dir(file("src/main/resources/backend/vendor"))
        doLast {
            // WebView 정적 파일 동기화 (stale 파일 방지를 위해 기존 디렉토리 삭제 후 복사)
            file("src/main/resources/webview").deleteRecursively()
            copy {
                from(file("webview/dist"))
                into(file("src/main/resources/webview"))
            }
            // Node.js 백엔드 번들 복사 (+ win32 Job Object 래퍼 / BASH_ENV 자산)
            file("src/main/resources/backend").mkdirs()
            copy {
                from(file("backend/dist/backend.mjs"))
                from(file("backend/dist/win-job-wrapper.ps1"))
                from(file("backend/dist/win-bash-env.sh"))
                into(file("src/main/resources/backend"))
            }
            // Desktop-notification executables, shipped in a `vendor/` directory beside
            // backend.mjs because that is where notifier.ts resolves them (see
            // backend/src/system-notifications/vendor/README.md). Wiped first so a file
            // dropped upstream does not linger. The macOS bundle's executable bit has to
            // survive the copy — without it the bundle installs but cannot run.
            // Keep all three copy sites (backend/esbuild.mjs, here, standalone tgz) in step.
            // This only gets the files INTO the plugin jar. Getting them onto a user's
            // machine is a fourth step — PluginResourceExtractor.extractBackend — which
            // unpacks the whole `/backend/` tree and so needs no entry per file. It used
            // to copy two names instead, and this directory reached nobody who installed
            // from the Marketplace.
            file("src/main/resources/backend/vendor").deleteRecursively()
            copy {
                from(file("backend/dist/vendor"))
                into(file("src/main/resources/backend/vendor"))
            }
            // The bundle directory is named after the product, not after upstream's
            // binary; setExecutable on a path that does not exist returns false and
            // says nothing, so a stale name here ships a bundle that cannot run.
            file("src/main/resources/backend/vendor/Swttch Notifier.app/Contents/MacOS/terminal-notifier")
                .setExecutable(true, false)
        }
    }

    register("syncPanelLoadingMessages") {
        description = "Copy panel loading translations from the webview locale catalog into plugin resources"
        val localesDir = file("webview/src/i18n/locales")
        val languageMapFile = file("webview/src/i18n/languageMap.ts")
        val outDir = file("src/main/resources/messages/panel-loading")
        // Reads the webview locale SOURCE, not webview/dist — the catalog is inlined into
        // the JS bundle at build time, so the built artifact has no JSON to copy. Depending
        // on the source also keeps this task independent of buildWebviewFrontend.
        inputs.dir(localesDir)
        inputs.file(languageMapFile)
        outputs.dir(outDir)
        doLast {
            // Parse LANGUAGE_TO_LOCALE so the "setting value → locale" table keeps exactly one
            // source (languageMap.ts). Files land named after the `uiLanguage` SETTING VALUE
            // (korean.json, chinese.json), so PanelLoadingMessages can use the value read from
            // settings.js directly as a file name and never carries a second copy of the table.
            val body = languageMapFile.readText()
                .substringAfter("LANGUAGE_TO_LOCALE")
                .substringAfter('{')
                .substringBefore('}')
            val mapping = Regex("""'?([A-Za-z-]+)'?\s*:\s*'([A-Za-z-]+)'""")
                .findAll(body)
                .associate { it.groupValues[1] to it.groupValues[2] }
            if (mapping.isEmpty()) {
                throw GradleException(
                    "[syncPanelLoadingMessages] LANGUAGE_TO_LOCALE을 ${languageMapFile}에서 읽지 못했습니다. " +
                        "표의 형식이 바뀌었다면 이 태스크의 정규식도 함께 고쳐야 합니다."
                )
            }
            val missing = mapping.values
                .map { locale -> File(localesDir, "$locale/panelLoading.json") }
                .filterNot { it.isFile }
            if (missing.isNotEmpty()) {
                throw GradleException(
                    "[syncPanelLoadingMessages] panelLoading.json이 없는 로케일이 있습니다: " +
                        missing.joinToString { it.parentFile.name }
                )
            }
            outDir.deleteRecursively()
            outDir.mkdirs()
            mapping.forEach { (language, locale) ->
                File(localesDir, "$locale/panelLoading.json").copyTo(File(outDir, "$language.json"))
            }
            println("[syncPanelLoadingMessages] ${mapping.size}개 언어 복사 완료 → $outDir")
        }
    }

    named<ProcessResources>("processResources") {
        dependsOn("verifyBuildVersions", "syncPanelLoadingMessages")
        // Inject pluginVersion into plugin-info.properties so the runtime can read it
        // without touching internal PluginManager APIs (which were marked
        // @ApiStatus.Internal in IntelliJ 2026.2). See NodeBackendService.getPluginVersion().
        val pluginVer = providers.gradleProperty("pluginVersion").get()
        val pluginName = providers.gradleProperty("pluginName").get()
        inputs.property("pluginVersion", pluginVer)
        inputs.property("pluginName", pluginName)
        filesMatching("plugin-info.properties") {
            expand("version" to pluginVer, "name" to pluginName)
        }
    }
}
