import AVFoundation
import Foundation
import Testing
@testable import MovixTV

/// Segments HEVC en MPEG-TS remis en MP4 fragmenté.
struct HevcFragmentsTests {
    /// 64 × 64, six images à 25 par seconde et un son AAC de 48 kHz.
    private static let segment = Data(base64Encoded: """
        R0AREABC8CUAAcEAAP8B/wAB/IAUSBIBBkZGbXBlZwlTZXJ2aWNlMDF3fEPK////////////////////////////////////////////////////////////////////////////////
        //////////////////////////////////////////////////////////////////////////////////////////////////////////////9HQAAQAACwDQABwQAAAAHwACqxBLL/
        ////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////
        /////////////////////////////////////////////////////////////////////////////////0dQABAAArAdAAHBAADhAPAAJOEA8AYFBEhFVkMP4QHwAGw3z4r/////////
        ////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////
        ////////////////////////////////////////////////////R0EAMAdQAAB7DH4AAAAB4AAAgMAKMQAJEKERAAfYYQAAAAFGAVAAAAABQAEMAf//AWAAAAMAkAAAAwAAAwAelZAJ
        AAAAAUIBAQFgAAADAJAAAAMAAAMAHqAggQWWVkkkyvAWgIAAAAMAgAAADIQAAAABRAHBcrQiQAAAASgBrx2AvNfvIWpzBgs2ARn9n0oXaHZiFAA+8Golb2UN9AZm91C3gzUkHtDl9Bhy
        j1NP9kzZF55e7SCkOCSHRSpHAQARfhcaZaiv//+7Q4C9LpbWqMIQa3WwWwg7iC5AE/B1GH0JL/j5ggeE1qfGh48FXazqmoKTgZcQThz0SlmKTO/aKn3cWsAwMEiGXkxfCZmB511yUx6Y
        caztqFOKTy/oUoO0WEvwZqyCU2NoZKTrv/hQLfqm8/OlWzp4MSkdx7AcpubtNnvZmR1Qhkp+ecXNVf2p0vO8eg2rlIbH70cz1XTaltgDB7RIn/E5HhMLCTfF2j3P00fGoxWkWkcBABJK
        vhVIvt7hdXKT3y0PTs2gv1PpqzETtF5aUa0aZtKn62vPLF4wn5XsWzCUFU3kNMvEnl49UnBec4KtnhhkrDx+UBzbaawx2aNmU5h8jOFpALt38/IgVkU7H+/9iH1uLpO5t5rCVaWjqCzU
        IH/52j18HsWleMWwwbkpowROl83uMElaseNj54yiHoqszfVVfwceBPfww9q5e3qlL5O4n39Vx7XZiKcb7aFqMJSPLJVEJ3PAhdxVBOuNRwEAE494Ib6aC2qy4iVmnD9Hhr53geP6cKX1
        IubuzR+kxlLCv92/6KKnXaLaJAAEVAgW0KqNRRIJx5YhtAnnfR8DLl6r1K7K3mJMNvEtzlZ0Tk8d2ZL+CI8ao9N54F3d8ongI+C7LIhayXDfmqFv89pECQD/Sdi6qY/etkpUImlkp1A2
        ki2oLtvjPt8/flm89ma8qLwv1zSwUIRXciSlWvJEGYUjHugQ+JpyF3AUiRK6GezXoI6IvtN75+9HAQAUVGpCURCz4M6IAzgfYRwnEbQ90hSewvSoeOxULLD7cHiBhgud4po0qZteyIeB
        iIvrbcFqdnClyyZH2UsLqQoTS0N03fw4Y65iiN5Zyn6uMTMTxeh1+OyEYjNsZCI2vheiCFyP+jJHQWDnzfU9j1vtZVdCQHNDmhscREhon1Y/53wHC+qYAm2Xx50VSoLl4aZ210pHpYlH
        21CARaAK+xZ9+ASETKk6+I4fZYfjOiXjBftlQWiG1TLiyEcBADVXAP//////////////////////////////////////////////////////////////////////////////////////
        ////////////////////////////FJKtoH8FAI6iM8fFDh9P7YfaH1lKc/vw6QKHoTok39y2ZwVsBOTomZLmkpE1lg8VBvOiAn4MsF06xTefUsI4UIOKbc7RTa9h/E9B5V8BZ+ZaSP/E
        b3SaWQ84nK7gYv/wR0EAFgAAAeAAAIDACjEACWUBEQAH9IEAAAABRgFQAAAAAQIB0BlfhEY5rjxxbkJqJ69GVn//qxp3uj4XlOWv/vKa8kFAJ4NFBy+kn3WuKx9U9yWtGR3KL4T19VNz
        DG5J17n6lXWoxVtbBSu13Qnvx3vWbYHwu+aH6Pavg+PYHdPwYGae5jdE1Sb22GJys++RydN9UW9zGgCf54lj+rk+BVS1VvMhI2i8CMu5LD+SqPg2VVbH/yvin2afP1BHAQA3gwD/////
        ////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////
        ////////////////////////////tS4+9wzazWFvVfAL+fyH/jtIRYqtiq9KMOm2nRhxP/N80iWxNXuRkz+ZECWDLgPJLs1/HkdBADhSEAAAiRx+AP//////////////////////////
        /////////////////////////////////////////////////////////////////////////wAAAeAAAIDACjEACUjhEQAJEKEAAAABRgFQAAAAAQIB4ESX4YSQ/sUTvn8X0rH6SCW0
        TGUO9vzf2caeNHV+fs9vZx9hKTBlzMk66FSC+b3Kz+PABLPW3L5+P9gtxGGRfXUSjHhGR0AAEQAAsA0AAcEAAAAB8AAqsQSy////////////////////////////////////////////
        ////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////
        //////////////////////////////////////9HUAARAAKwHQABwQAA4QDwACThAPAGBQRIRVZDD+EB8ABsN8+K////////////////////////////////////////////////////
        ////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////
        /////////0dBADlqAP//////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////
        /////////////////wAAAeAAAICABSEACSzBAAAAAUYBUAAAAAEAAeAk//osKYD+FAKtFxCvNpCGRJ0uEHmewHkm+rHZgd7+jmI8e3UCHNYufWslrFbQy7njR0EAOh4QAACXLH4A////
        //////////////////////////8AAAHgAACAwAoxAAmdQREACUjhAAAAAUYBUAAAAAECAdAoldfcRAY5l6P69B0lSmSBM39o1Ee5jSRXm65sK6uwZGrPU2AW/PuTLhq+SqfPobf1iQuk
        tl182YQwfbfWzNwJCCUeFOC5rYuagvn6t28EQHRcM7qTgXeCTYt2cpbmFjNKUo3C+1qQzhG2099g6SA+b1/6YXiatuJHQQA7cwD/////////////////////////////////////////
        //////////////////////////////////////////////////////////////////////////////////////////////////////////////8AAAHgAACAwAoxAAmBIREACWUBAAAA
        AUYBUAAAAAEAAeCCL1/cYUz+xRHW/D35oY4bUfLcA/J3jUt2c3+Aundmr+lNs0dBATABQAAAAcADq4CABSEACQGh//FMgAmf/NwATGF2YzYzLjEuMTAyAEJJKlg5LTG7tNampcgCCIIg
        iRa7jigeVNNl41VVfKabLx48ePyyzRRUoyTG7tNampcgAAAADv/xTIANX/whRGzmZkxZJ2RdEnBRt/jz/Xx+/n+m/38/63+PKx6seADHqx5ADanZtzGay2We4UXv9lIsOx/LZfA6wR/p
        6C4kQhiZ8omWXPWcCZgV6FehXoV6bL8GRwEBEbYsWPVjwAY9WPIAAABw//FMgAif/CF1D/+ATJUZP4/p+vXHHnTqcOGtB/4bS+58fGZt330AfGYD30AfHwB7+8I+PiZFnoZP4/p+vXHH
        nQAAABz/8UyACT/8IRUP/4BAFEAkJz3/x//F/5f7/7ypeqSrCKKJa9BjRRRRRRd0UURESEIQioEUALPKAfE57/4//i/8v9/95UsAAADg//FMgAif/CEVD/+AQJQEjfP/T/6/7f+3/KpJ
        F0BHAQESfTduQhRF9N30oZRQagGMvcmRtYUgRZ6G+f+n/1/2/9v+VSAAAAOA//FMgAi//CEVD/+AQRUc8/3/+v8//p/piXWhrdj5TzpOxs88885+Y4n2KPOecHUoLQI0QQs9Dnn+//1/
        n/9P9MSwAAAH//FMgAi//CEVD/+AQBUd9/3/+v8//p/pi5JRrKDzzx0qjgeeeeeeuZ397AErYl5IYwMTACz0O+/7//X+f/0/0xcAAAAc//FMgAsf/EcBARMhFQ//gD8VHff/T/6/7/+X
        +11JxSF40IyNjwEbH4IUUdKEMIqKKKOijpo6DUGNgbWBWZGtRYPws9Dvv/p/9f9//L/a6kAGhGRseAjY/BAAA4D/8UyACJ/8IRUP/4BAk0Tt9/8f/xf+X+/+0SQ13576HyiiWvaY0UUR
        RRREqhXVUVVGKBFnob7/4//i/8v9/9okAAAAcP/xTIAI3/whFQ//gEEixS3z/f/6/z/8/7UvL0mRQCRImKPNRwEBFFRCQkJCZz6NeufTWcEpSWRlBCz0N8/3/+v8//P+1LwAAABw//FM
        gAj//CElD/+ATZUZ7+v2+vbrz993qWuSxtk7JDs27duPz+e8fb7bR2fOMYfbaB84wf7bZsWehnv6/b69uvP33YAAADj/8UyAC3/8IUTS5mfO0SdkXZJ2SbP38+/2/Xz+3r79X/XiwB/J
        z1ZqWtkDRM1xM+k3y1CrkfzUUb7L7z5QIpvGeKQD4HwPgTor0K9CvQxHAQE1nAD/////////////////////////////////////////////////////////////////////////////
        /////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////2H4+x16P8/1
        4sAAAHD/8UyAAd/8IUDaRgjBwA==
        """, options: .ignoreUnknownCharacters)!

    /// Le système lit le résultat : toutes les images et tout le son, à leur place.
    @Test func theSystemReadsTheResult() async throws {
        let fragments = try #require(TransportStream(Self.segment).flatMap(HevcFragments.init))
        let file = URL.temporaryDirectory.appending(path: "hevc-\(UUID().uuidString).mp4")
        try (try #require(fragments.initialization()) + fragments.fragment()).write(to: file)
        defer { try? FileManager.default.removeItem(at: file) }
        let asset = AVURLAsset(url: file)
        let video = try #require(try await asset.loadTracks(withMediaType: .video).first)
        let audio = try #require(try await asset.loadTracks(withMediaType: .audio).first)
        #expect(try await video.load(.naturalSize) == CGSize(width: 64, height: 64))
        let reader = try AVAssetReader(asset: asset)
        let images = AVAssetReaderTrackOutput(track: video, outputSettings: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange])
        let sound = AVAssetReaderTrackOutput(track: audio, outputSettings: nil)
        reader.add(images)
        reader.add(sound)
        #expect(reader.startReading())
        var times: [Double] = [], frames = 0
        while let sample = images.copyNextSampleBuffer() {
            if CMSampleBufferGetImageBuffer(sample) != nil { times.append(CMSampleBufferGetPresentationTimeStamp(sample).seconds) }
        }
        while let sample = sound.copyNextSampleBuffer() { frames += CMSampleBufferGetNumSamples(sample) }
        #expect(times.count == 6)
        #expect(zip(times, times.dropFirst()).allSatisfy { abs($1 - $0 - 0.04) < 0.001 })
        #expect(frames == 13)
    }

    @Test func leavesOtherStreamsAlone() {
        #expect(TransportStream(Data(repeating: 1, count: 1000)) == nil)
        #expect(TransportStream(Self.segment.prefix(188)) == nil)
    }

    /// Un son horodaté n'importe comment reprend à la suite du segment d'avant ; un son juste n'est pas touché.
    @Test func realignsSoundWithAForeignClock() throws {
        let stream = try #require(TransportStream(Self.segment)), audio = try #require(stream.track(0x0F))
        let units = stream.units(audio)
        var normal = try #require(AacSound(units))
        let touched = normal.align(on: 133_200, after: nil)
        #expect(normal.frames.count == 13 && !touched)
        var same = stream
        normal.write(into: &same)
        #expect(Data(same.bytes) == Self.segment)
        var fragments = try #require(HevcFragments(stream))
        #expect(fragments.alignSound(after: nil) == nil)

        var foreign = stream
        for unit in units { foreign.setTime(unit.shown + 300_000_000, at: unit.stamp) }
        var sound = try #require(AacSound(foreign.units(audio)))
        #expect(sound.frames[0].time == units[0].shown + 300_000_000)
        var moved = sound.align(on: 133_200, after: 126_900)
        #expect(moved)
        #expect(sound.end == 126_900 + 13 * 1920)
        var repaired = foreign
        sound.write(into: &repaired)
        #expect(repaired.units(audio).first?.shown == 126_900)
        // Décalage choisi à la main, au-delà du segment, et avant zéro (l'horloge fait le tour).
        repaired.delaySound(by: 30 * 90_000)
        #expect(repaired.units(audio).first?.shown == 126_900 + 2_700_000)
        repaired.delaySound(by: -30 * 90_000 - 126_901)
        #expect(repaired.units(audio).first?.shown == (1 << 33) - 1)
        sound = try #require(AacSound(foreign.units(audio)))
        moved = sound.align(on: 133_200, after: 900_000_000)
        #expect(moved)
        #expect(sound.end == 133_200 + 13 * 1920)
    }

    /// Son annoncé mais jamais envoyé : la chaîne reste lisible, sans piste son.
    @Test func keepsTheImageOfASilentChannel() async throws {
        let whole = [UInt8](Self.segment)
        let packets = stride(from: 0, to: whole.count, by: 188).map { Array(whole[$0..<$0 + 188]) }
        let silent = Data(packets.filter { Int($0[1] & 31) << 8 | Int($0[2]) != 257 }.joined())
        let fragments = try #require(TransportStream(silent).flatMap(HevcFragments.init))
        #expect(fragments.missesSound)
        let file = URL.temporaryDirectory.appending(path: "silent-\(UUID().uuidString).mp4")
        try (try #require(fragments.initialization()) + fragments.fragment()).write(to: file)
        defer { try? FileManager.default.removeItem(at: file) }
        let asset = AVURLAsset(url: file)
        #expect(try await asset.loadTracks(withMediaType: .video).count == 1)
        #expect(try await asset.loadTracks(withMediaType: .audio).isEmpty)
    }

    @Test func shiftedSoundStartsEarly() {
        #expect(HlsRewriter.startEarly("#EXTM3U\n#EXTINF:6.0,\na.ts\n#EXTINF:6.0,\nb.ts") == "#EXTM3U\n#EXT-X-START:TIME-OFFSET=0\n#EXTINF:6.0,\na.ts\n#EXTINF:6.0,\nb.ts")
    }

    @Test func announcesTheMp4Header() {
        let list = "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:6\n#EXTINF:6.0,\na.ts\n#EXTINF:6.0,\nb.ts"
        #expect(HlsRewriter.addInitialization("init.mp4", to: list)
            == "#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:6\n#EXT-X-MAP:URI=\"init.mp4\"\n#EXTINF:6.0,\na.ts\n#EXTINF:6.0,\nb.ts")
    }
}
