// Encodeur Dolby Digital (AC-3) 5.1 : FFmpeg, pour com.movix.ffmpeg.Ac3Encoder.
// Entrée : PCM 16 bits entrelacé, dans l'ordre d'Android (avant gauche, avant
// droit, centre, basses, arrière gauche, arrière droit), qui est aussi celui
// du 5.1 de FFmpeg.
#include <jni.h>

#include <cstdint>
#include <cstring>

extern "C" {
#include <libavcodec/avcodec.h>
#include <libavutil/channel_layout.h>
}

namespace {

const int kChannels = 6;

struct Encoder {
  AVCodecContext* context;
  AVFrame* frame;
  AVPacket* packet;
};

void release(Encoder* encoder) {
  if (!encoder) return;
  av_packet_free(&encoder->packet);
  av_frame_free(&encoder->frame);
  avcodec_free_context(&encoder->context);
  delete encoder;
}

}  // namespace

extern "C" {

JNIEXPORT jlong JNICALL Java_com_movix_ffmpeg_Ac3Encoder_nativeOpen(
    JNIEnv*, jclass, jint sampleRate, jint bitRate) {
  const AVCodec* codec = avcodec_find_encoder(AV_CODEC_ID_AC3);
  if (!codec) return 0;
  Encoder* encoder = new Encoder();
  encoder->context = avcodec_alloc_context3(codec);
  encoder->frame = av_frame_alloc();
  encoder->packet = av_packet_alloc();
  if (!encoder->context || !encoder->frame || !encoder->packet) {
    release(encoder);
    return 0;
  }
  AVCodecContext* context = encoder->context;
  context->sample_rate = sampleRate;
  context->bit_rate = bitRate;
  context->sample_fmt = AV_SAMPLE_FMT_FLTP;
  context->time_base = AVRational{1, sampleRate};
  const AVChannelLayout layout = AV_CHANNEL_LAYOUT_5POINT1;
  AVFrame* frame = encoder->frame;
  if (av_channel_layout_copy(&context->ch_layout, &layout) < 0 ||
      avcodec_open2(context, codec, nullptr) < 0) {
    release(encoder);
    return 0;
  }
  frame->nb_samples = context->frame_size;
  frame->format = context->sample_fmt;
  frame->sample_rate = sampleRate;
  if (av_channel_layout_copy(&frame->ch_layout, &context->ch_layout) < 0 ||
      av_frame_get_buffer(frame, 0) < 0) {
    release(encoder);
    return 0;
  }
  return reinterpret_cast<jlong>(encoder);
}

// Encode une trame (1536 échantillons par canal) et rend sa taille en octets,
// ou une valeur négative en cas d'erreur.
JNIEXPORT jint JNICALL Java_com_movix_ffmpeg_Ac3Encoder_nativeEncode(
    JNIEnv* env, jclass, jlong handle, jobject pcm, jobject output) {
  Encoder* encoder = reinterpret_cast<Encoder*>(handle);
  if (!encoder) return -1;
  AVFrame* frame = encoder->frame;
  const int samples = frame->nb_samples;
  const int16_t* in = static_cast<const int16_t*>(env->GetDirectBufferAddress(pcm));
  uint8_t* out = static_cast<uint8_t*>(env->GetDirectBufferAddress(output));
  if (!in || !out ||
      env->GetDirectBufferCapacity(pcm) < static_cast<jlong>(samples) * kChannels * 2) {
    return -1;
  }
  int result = av_frame_make_writable(frame);
  if (result < 0) return result;
  for (int channel = 0; channel < kChannels; channel++) {
    float* plane = reinterpret_cast<float*>(frame->extended_data[channel]);
    for (int i = 0; i < samples; i++) {
      plane[i] = in[i * kChannels + channel] / 32768.0f;
    }
  }
  result = avcodec_send_frame(encoder->context, frame);
  if (result < 0) return result;
  result = avcodec_receive_packet(encoder->context, encoder->packet);
  if (result < 0) return result;
  const int size = encoder->packet->size;
  if (env->GetDirectBufferCapacity(output) < size) {
    av_packet_unref(encoder->packet);
    return -1;
  }
  memcpy(out, encoder->packet->data, size);
  av_packet_unref(encoder->packet);
  return size;
}

JNIEXPORT void JNICALL Java_com_movix_ffmpeg_Ac3Encoder_nativeClose(
    JNIEnv*, jclass, jlong handle) {
  release(reinterpret_cast<Encoder*>(handle));
}

}  // extern "C"
