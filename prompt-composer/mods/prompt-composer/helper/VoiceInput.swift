// VoiceInput: on-device speech-to-text helper for the Herdr Prompt Composer mod.
//
// Records from the default microphone and transcribes with Apple's
// SpeechAnalyzer (same engine family as Voice Memos transcription).
//
// Usage (must run as the .app bundle so it owns its own TCC permissions):
//   open -n -a VoiceInput.app --args --id <id> [--locale en-US] [--max 300]
//        [--dir ~/.cache/prompt-composer]
//
// Files in <dir>:
//   <id>.live.txt   rewritten on every update: finalized text + current volatile text
//   <id>.final.txt  written once when finished (finalized text only)
//   <id>.status     one word: starting | recording | finishing | done | error: <msg>
//   <id>.stop       created by the caller to stop recording (or send SIGTERM)

import AVFoundation
import Foundation
import Speech

struct Options {
    var id = "test"
    var locale = "en-US"
    var maxSeconds = 300.0
    var dir = FileManager.default.homeDirectoryForCurrentUser
        .appendingPathComponent(".cache/prompt-composer").path
}

func parseOptions() -> Options {
    var o = Options()
    var args = CommandLine.arguments.dropFirst().makeIterator()
    while let a = args.next() {
        switch a {
        case "--id": o.id = args.next() ?? o.id
        case "--locale": o.locale = args.next() ?? o.locale
        case "--max": o.maxSeconds = Double(args.next() ?? "") ?? o.maxSeconds
        case "--dir": o.dir = args.next() ?? o.dir
        default: break
        }
    }
    return o
}

final class Output: @unchecked Sendable {
    let base: URL
    private let lock = NSLock()
    private var finalized = ""
    private var volatile = ""

    init(dir: String, id: String) {
        try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
        base = URL(fileURLWithPath: dir).appendingPathComponent(id)
    }

    func file(_ ext: String) -> URL { base.appendingPathExtension(ext) }

    func status(_ s: String) {
        try? (s + "\n").write(to: file("status"), atomically: true, encoding: .utf8)
        FileHandle.standardError.write(("[status] " + s + "\n").data(using: .utf8)!)
    }

    func update(text: String, isFinal: Bool) {
        lock.lock()
        if isFinal { finalized += text; volatile = "" } else { volatile = text }
        let live = finalized + volatile
        lock.unlock()
        try? live.write(to: file("live.txt"), atomically: true, encoding: .utf8)
        print(isFinal ? "[final] \(text)" : "[partial] \(text)")
        fflush(stdout)
    }

    func writeFinal() {
        lock.lock(); let t = finalized; lock.unlock()
        try? t.write(to: file("final.txt"), atomically: true, encoding: .utf8)
    }
}

final class StopFlag: @unchecked Sendable {
    private let lock = NSLock()
    private var stopped = false
    func set() { lock.lock(); stopped = true; lock.unlock() }
    var isSet: Bool { lock.lock(); defer { lock.unlock() }; return stopped }
}

func run(_ o: Options) async -> Int32 {
    let out = Output(dir: o.dir, id: o.id)
    for ext in ["live.txt", "final.txt", "stop"] { try? FileManager.default.removeItem(at: out.file(ext)) }
    out.status("starting")

    guard await AVCaptureDevice.requestAccess(for: .audio) else {
        out.status("error: microphone permission denied"); return 2
    }

    let locale = Locale(identifier: o.locale)
    let transcriber = SpeechTranscriber(locale: locale, preset: .progressiveTranscription)
    let module = transcriber

    // Make sure the language model is on device (downloads if needed).
    do {
        if let req = try await AssetInventory.assetInstallationRequest(supporting: [module]) {
            out.status("downloading model")
            try await req.downloadAndInstall()
        }
    } catch {
        out.status("error: model install failed: \(error)"); return 3
    }

    guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [module]) else {
        out.status("error: no compatible audio format"); return 4
    }

    let analyzer = SpeechAnalyzer(modules: [module])
    let (inputs, builder) = AsyncStream<AnalyzerInput>.makeStream()

    // Consume results.
    let resultsTask = Task {
        do {
            for try await r in transcriber.results { out.update(text: String(r.text.characters), isFinal: r.isFinal) }
        } catch {
            out.status("error: results failed: \(error)")
        }
    }

    do {
        try await analyzer.start(inputSequence: inputs)
    } catch {
        out.status("error: analyzer start failed: \(error)"); return 5
    }

    // Microphone -> convert to analyzer format -> analyzer input stream.
    let engine = AVAudioEngine()
    let input = engine.inputNode
    let micFormat = input.outputFormat(forBus: 0)
    guard let converter = AVAudioConverter(from: micFormat, to: format) else {
        out.status("error: cannot convert \(micFormat) to \(format)"); return 6
    }
    input.installTap(onBus: 0, bufferSize: 4096, format: micFormat) { buffer, _ in
        let ratio = format.sampleRate / micFormat.sampleRate
        let capacity = AVAudioFrameCount(Double(buffer.frameLength) * ratio) + 1024
        guard let converted = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: capacity) else { return }
        var fed = false
        var err: NSError?
        converter.convert(to: converted, error: &err) { _, status in
            if fed { status.pointee = .noDataNow; return nil }
            fed = true; status.pointee = .haveData; return buffer
        }
        if err == nil, converted.frameLength > 0 { builder.yield(AnalyzerInput(buffer: converted)) }
    }
    do {
        engine.prepare()
        try engine.start()
    } catch {
        out.status("error: audio engine start failed: \(error)"); return 7
    }
    out.status("recording")

    // Stop on: <id>.stop file, SIGTERM/SIGINT, or max duration.
    let stop = StopFlag()
    signal(SIGTERM, SIG_IGN); signal(SIGINT, SIG_IGN)
    let sources = [SIGTERM, SIGINT].map { sig -> DispatchSourceSignal in
        let s = DispatchSource.makeSignalSource(signal: sig, queue: .main)
        s.setEventHandler { stop.set() }
        s.resume()
        return s
    }
    let started = Date()
    while !stop.isSet {
        if FileManager.default.fileExists(atPath: out.file("stop").path) { break }
        if Date().timeIntervalSince(started) >= o.maxSeconds { break }
        try? await Task.sleep(nanoseconds: 150_000_000)
    }
    _ = sources

    out.status("finishing")
    engine.stop()
    input.removeTap(onBus: 0)
    builder.finish()
    do {
        try await analyzer.finalizeAndFinishThroughEndOfInput()
    } catch {
        out.status("error: finalize failed: \(error)")
    }
    await resultsTask.value
    out.writeFinal()
    try? FileManager.default.removeItem(at: out.file("stop"))
    out.status("done")
    return 0
}

let code = await run(parseOptions())
exit(code)
