package com.movix.ffmpeg;

import androidx.media3.decoder.ffmpeg.FfmpegLibrary;
import java.nio.ByteBuffer;

/** Encode du son 5.1 (PCM 16 bits) en Dolby Digital, une trame à la fois. */
public final class Ac3Encoder implements AutoCloseable {
  /** Échantillons par canal dans une trame Dolby Digital. */
  public static final int FRAME_SAMPLES = 1536;

  public static final int CHANNELS = 6;

  /** Octets de PCM attendus par {@link #encode}. */
  public static final int PCM_FRAME_BYTES = FRAME_SAMPLES * CHANNELS * 2;

  /** Plus grande trame du format (640 kbit/s à 32 kHz). */
  public static final int MAX_FRAME_BYTES = 3840;

  private long handle;

  private Ac3Encoder(long handle) {
    this.handle = handle;
  }

  /** {@code null} si la bibliothèque manque ou refuse ces réglages. */
  public static Ac3Encoder open(int sampleRate, int bitRate) {
    if (!FfmpegLibrary.isAvailable()) return null;
    try {
      long handle = nativeOpen(sampleRate, bitRate);
      return handle == 0 ? null : new Ac3Encoder(handle);
    } catch (UnsatisfiedLinkError e) {
      return null;
    }
  }

  /**
   * Encode {@link #PCM_FRAME_BYTES} octets de {@code pcm} dans {@code output}, deux tampons directs
   * lus et écrits depuis leur début. Rend la taille de la trame, négative en cas d'erreur.
   */
  public int encode(ByteBuffer pcm, ByteBuffer output) {
    return nativeEncode(handle, pcm, output);
  }

  @Override
  public void close() {
    if (handle != 0) nativeClose(handle);
    handle = 0;
  }

  private static native long nativeOpen(int sampleRate, int bitRate);

  private static native int nativeEncode(long handle, ByteBuffer pcm, ByteBuffer output);

  private static native void nativeClose(long handle);
}
