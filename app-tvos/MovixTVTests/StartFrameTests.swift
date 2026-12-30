import CoreMedia
import Foundation
import Testing
import VideoToolbox
@testable import MovixTV

/// Image de départ ajoutée aux flux H.264 qui n'en ont pas.
struct StartFrameTests {
    /// Début d'un segment MPEG-TS de 64 × 64 qui commence par une image complète mais pas IDR.
    private static let segment = Data(base64Encoded: """
        R0AREgBC8CUAAcEAAP8B/wAB/IAUSBIBBkZGbXBlZwlTZXJ2aWNlMDF3fEPK////////////////////////////////////////////////////////////////////////////////
        //////////////////////////////////////////////////////////////////////////////////////////////////////////////9HQAASAACwDQABwQAAAAHwACqxBLL/
        ////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////
        /////////////////////////////////////////////////////////////////////////////////0dQABIAArASAAHBAADhAPAAG+EA8AAVvU1W////////////////////////
        ////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////
        ////////////////////////////////////////////////////R0EAPwdQAAHTlH4AAAAB4AAAgMAKMQATjuERABM6gQAAAAEJ8AAAAAFnZAAKrNmEJsBEAAADAAQAAAMAyDxIlmgA
        AAABaOl4OSyLAAABBgYBxIAAAAFBiPSH/9QdVp08b0hu5Sdjc657E5VCqY2abcOLs7+QdxZGJnKSwqLItXifkamK/BEOllUJju1HDD6GshysKhjkxvY5l/kIan/g+8GxhNz/0T+8Ti+0
        wJY2XYUD7R7SRRZ7/UIgsvtHAQAQQkxn0IYa2EGZ7o3/mYDG+di/sS6O9miPF6xVs6yjSZFwWdaXVhLFAgKPId7FxORg7D2f7nosDTV/NI8gH0GD1L3e9aSUCf8HF9TieVmB6vBu+yqh
        BdLZfNbKUgKs6M1X30NJTIMp9n48A26waVjXUPq1zt3rqlfgnuB7jL07NJppW1j/+X6zzuOyYb1kheGgMYkdcXHOwSltGKNvdJQTQged+/FINosaXRvHWpUsDAys/GTtgkhIQEcBABEN
        ADwXTl3CNYV9jhs3EB1ClgPz5bSiPKhUQ3+91BZtNBDDO+bqqDs/fpXCHP69oqIZHPgHt9uAAIoi3mL9WhyPmWeCeCLgVEM1x/SEOKCF+HiBR/KtU6klFzx7fg9v7yDZTHzACYy2c3ct
        ZtbnFCPivLSt1MFS4Fh+OpFgwnDOJihnkltynJBxUx8MsY2FrhJGptC98qOdP9FJVHA3cJ7SiQbdW95S+yNsl3oJU7xmbutEQo/UmT+ZRwEAMjsA////////////////////////////
        /////////////////////////////////////////////////9c94ja1SdjusAkG8mESWYPQugRsbeiBc5PLYnWMkoezdtLmMMfTeVBFaH90U81AgKeE0Z3FoDDzJcRP9hbpLTbylBCg
        gd/lYwUPK24RVVgTAHkPbbEauVseMewtHAvuArW7ENDuJnrA1c0qJBH9XtXabY/py6jk4mrqgaBHQQAzgxAAAdqcfgD/////////////////////////////////////////////////
        ////////////////////////////////////////////////////////////////////////////////////////////////////////////////////AAAB4AAAgMAKMQATcsERABNW
        oQAAAAEJ8AAAAAEBn/FkkLfsc6/NTMnLgPMMwpwHT+oW6UdBADRHEAAB4aR+AP//////////////////////////////////////////////////////////////////////////////
        //////8AAAHgAACAwAoxABPHIREAE3LBAAAAAQnwAAAAAUGb9HyZRURNLJ9+64/5FqBWQAeqVnb9mvhxiOL6jumJw7zedSlDE75AN6vzN1IQ47G5MRB/W9J6QxqZJokfjDh48KRESU+S
        hky6CPEW6tZ80/0gR0EANZEQAAHorH4A////////////////////////////////////////////////////////////////////////////////////////////////////////////
        ////////////////////////////////////////////////////////////////////////////AAAB4AAAgMAKMQATqwERABOO4QAAAAEJ8AAAAAEBnhN5C3/GSEBHQQA2ShAAAe+0
        fgD/////////////////////////////////////////////////////////////////////////////////////////AAAB4AAAgMAKMQAT/2ERABOrAQAAAAEJ8AAAAAFBmhZfhDJl
        MJP/cXeEkTtVHqiQkKAjInf2MTZ+xVCGwjMQsK8yZff4MTeIE8EArxKJ9ZuAZ+XtrEQbhIp8CLfdQ/VU1A8wPKPs1kDGj3u9b0dBADeGEAAB9rx+AP//////////////////////////
        ////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////
        //8AAAHgAACAwAoxABPjQREAE8chAAAAAQnwAAAAAQGeNWpC38aID70i7/PpuKrqGLxQ
        """, options: .ignoreUnknownCharacters)!

    private func video(_ ts: Data) -> [[UInt8]] {
        stride(from: 0, to: ts.count, by: 188).map { [UInt8](ts[$0..<$0 + 188]) }.filter { Int($0[1] & 31) << 8 | Int($0[2]) == 256 }
    }

    private func types(_ ts: Data) -> [UInt8] {
        let data = video(ts).flatMap { p in p[(p[3] & 0x20 != 0 ? 5 + Int(p[4]) : 4)...] }
        return StartFrame.nalUnits(data).compactMap { $0.first.map { $0 & 31 } }
    }

    @Test func addsOneFrameAndKeepsTheRest() throws {
        #expect(!types(Self.segment).contains(5))
        let out = try #require(StartFrame.insert(into: Self.segment))
        #expect(types(out).filter { $0 == 5 }.count == 1)
        #expect((out.count - Self.segment.count) % (188 * 16) == 0)
        // Les compteurs se suivent : le lecteur ne croit pas à une perte.
        let counters = video(out).map { $0[3] & 15 }
        #expect(zip(counters, counters.dropFirst()).allSatisfy { ($0 + 1) & 15 == $1 })
        // Rien à ajouter la deuxième fois, ni à ce qui n'est pas du MPEG-TS.
        #expect(StartFrame.insert(into: out) == nil)
        #expect(StartFrame.insert(into: Data(repeating: 1, count: 1000)) == nil)
    }

    /// Le décodeur du système accepte l'image : grise, à la taille du flux.
    @Test func theSystemDecodesTheFrame() throws {
        let nals = StartFrame.nalUnits(video(Self.segment).flatMap { p in p[(p[3] & 0x20 != 0 ? 5 + Int(p[4]) : 4)...] })
        let sps = Array(try #require(nals.first { $0.first! & 31 == 7 }))
        let frame = try #require(StartFrame.idr(sps: sps))
        var format: CMFormatDescription?
        sps.withUnsafeBufferPointer { s in
            frame.pps.withUnsafeBufferPointer { p in
                _ = CMVideoFormatDescriptionCreateFromH264ParameterSets(allocator: nil, parameterSetCount: 2, parameterSetPointers: [s.baseAddress!, p.baseAddress!],
                                                                        parameterSetSizes: [s.count, p.count], nalUnitHeaderLength: 4, formatDescriptionOut: &format)
            }
        }
        let unit = withUnsafeBytes(of: UInt32(frame.slice.count).bigEndian, Array.init) + frame.slice
        var block: CMBlockBuffer?
        CMBlockBufferCreateWithMemoryBlock(allocator: nil, memoryBlock: nil, blockLength: unit.count, blockAllocator: nil, customBlockSource: nil,
                                           offsetToData: 0, dataLength: unit.count, flags: kCMBlockBufferAssureMemoryNowFlag, blockBufferOut: &block)
        CMBlockBufferReplaceDataBytes(with: unit, blockBuffer: try #require(block), offsetIntoDestination: 0, dataLength: unit.count)
        var sample: CMSampleBuffer?
        CMSampleBufferCreateReady(allocator: nil, dataBuffer: block, formatDescription: format, sampleCount: 1, sampleTimingEntryCount: 0,
                                  sampleTimingArray: nil, sampleSizeEntryCount: 1, sampleSizeArray: [unit.count], sampleBufferOut: &sample)
        var session: VTDecompressionSession?
        VTDecompressionSessionCreate(allocator: nil, formatDescription: try #require(format), decoderSpecification: nil,
                                     imageBufferAttributes: [kCVPixelBufferPixelFormatTypeKey: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange] as CFDictionary,
                                     outputCallback: nil, decompressionSessionOut: &session)
        nonisolated(unsafe) var gray: (width: Int, luma: UInt8)?
        let status = VTDecompressionSessionDecodeFrame(try #require(session), sampleBuffer: try #require(sample), flags: [], infoFlagsOut: nil) { status, _, image, _, _ in
            guard status == noErr, let image else { return }
            CVPixelBufferLockBaseAddress(image, .readOnly)
            let luma = CVPixelBufferGetBaseAddressOfPlane(image, 0)!.assumingMemoryBound(to: UInt8.self)
            gray = (CVPixelBufferGetWidth(image), luma[CVPixelBufferGetBytesPerRowOfPlane(image, 0) * 30 + 30])
            CVPixelBufferUnlockBaseAddress(image, .readOnly)
        }
        #expect(status == noErr)
        #expect(gray?.width == 64 && gray?.luma == 128)
    }
}
