# Local background masks

The optional mask tool runs a SHA-256-pinned BiRefNet-lite FP32 ONNX graph locally. It emits a separate grayscale PNG and reports the source, model and mask digests. It does not alter the source asset or publish a derivative. Use the [image recipe workflow](RESALEFLOW-TOOLS.md) to review and apply the mask. Keep holes, cords, transparent components, damage, serial labels and other actual merchandise details visible.

## Setup

The CPU tool extra uses ONNX Runtime 1.32.0 and the existing Python 3.12 toolbox. Put the exact checkpoint in a private model directory outside Git. The artifact is 224,005,088 bytes. The tool checks the size and SHA-256 before it opens the graph. It has no download fallback, and CPU is the only enabled provider.

```sh
model_dir="$PWD/.resaleflow/models"
mkdir -p "$model_dir"
curl --fail --location --max-time 180 --max-filesize 224005088 \
  --output "$model_dir/birefnet-lite-fp32.onnx" \
  https://huggingface.co/onnx-community/BiRefNet_lite-ONNX/resolve/f82954f197e4671c1934c01d7dd85b9687c011b9/onnx/model.onnx
(
  cd "$model_dir"
  printf '%s  %s\n' 5600024376f572a557870a5eb0afb1e5961636bef4e1e22132025467d0f03333 birefnet-lite-fp32.onnx |
    sha256sum --check -
)
```

The publisher's file pointer specifies the digest and byte size. The revision is the exact verified upload commit. The author confirms MIT use of the BiRefNet-lite weights and equivalent conversions. Training datasets have their own terms. The tool neither includes nor accesses that data. [ONNX export](https://huggingface.co/onnx-community/BiRefNet_lite-ONNX/blob/main/onnx/model.onnx) · [Upload commit](https://huggingface.co/onnx-community/BiRefNet_lite-ONNX/commit/f82954f197e4671c1934c01d7dd85b9687c011b9) · [Weight-owner clarification](https://huggingface.co/ZhengPeng7/BiRefNet/discussions/23)

```sh
uv sync --locked --project tools/resaleflow-tools --extra background-model
scripts/resaleflow-tools image mask original.jpg \
  --assets "$model_dir" --output mask-candidate.png
```

### Candidate review

| Candidate | Finding |
| --- | --- |
| BiRefNet-lite | Published MIT FP32 ONNX conversion with identified base model and exact artifact metadata. Implemented as an optional CPU tool. The author identifies DIS-TR in the training lineage. [Base model card](https://huggingface.co/ZhengPeng7/BiRefNet_lite) |
| rembg and U²-Net | rembg is a reusable MIT wrapper with separately distributed weights. U²-Net has an upstream Apache-2.0 repository. We did not qualify a particular U²-Net checkpoint and conversion for the supported tool. [rembg](https://github.com/danielgatis/rembg) · [U²-Net](https://github.com/xuebinqin/U-2-Net) |
| IS-Net | The DIS project describes Apache-2.0 for code and the evaluation metric. The commercial-use request for the separate `isnet-general-use` weights remains open. [DIS license request](https://github.com/xuebinqin/DIS/issues/150) |
| SAM 2.1 | Meta expressly licenses checkpoint files under Apache-2.0. The tiny model is a candidate for operator point or box prompts. Model integration and timing remain unqualified. [Meta SAM 2](https://github.com/facebookresearch/sam2#license) · [ONNX export](https://huggingface.co/onnx-community/sam2.1-hiera-tiny-ONNX) |
| BiRefNet V2 | The author explicitly licenses released models and weights under MIT. DIS5K benchmark models differ from the general-use Lite checkpoint. V2 and the backbone's terms need separate review before the tool adopts it. [BiRefNet V2 model card](https://huggingface.co/ZhengPeng7/BiRefNet-V2-DIS5K) |

## What the model does

The graph takes a fixed 1024 × 1024 RGB sample, normalized with the published channel means and deviations. The runtime converts finite logits to 8-bit grayscale probabilities and resizes to the EXIF-oriented source dimensions. An optional source-hash-bound recipe applies the same perspective, crop and rotation as the renderer first. In that case the mask matches dimensions after geometry and before framing. The image-edit recipe treats the mask as a separate, digest-checked input.

Using two CPU threads and disabling ORT's CPU memory arena produced byte-identical meter and lamp masks compared with the default arena. Peak process RSS dropped from approximately 7.53 GiB to 6.79 GiB. The pinned graph has fixed spatial dimensions, so changing its input size requires another qualified artifact. CPU runs should stay sequential on a machine with sufficient free memory. GPU inference and inference from the app service are unqualified.

## Synthetic measurements

Measurements used a 13th Gen Intel Core i5-1335U on Linux amd64, CPython 3.12.15, ONNX Runtime 1.32.0 and two CPU threads. Each elapsed measurement includes a fresh session and weight verification. The last four scenes ran with a 10 GiB address-space cap and were measured in one sequential process, with a 6.81 GiB peak RSS. The separate one-thread meter run produced the same mask in 20.015 s and peaked at 6.82 GiB. Fewer threads did not reduce RAM in that comparison.

| 480 × 360 scene | Silhouette IoU | End-to-end | Observed limitation |
| --- | ---: | ---: | --- |
| Meter with attached cord | 0.9997 | 14.085 s | Small boundary over-selection |
| Low-contrast lamp | 0.9976 | 14.420 s | Minor edge error |
| Translucent bottle | 0.9962 | 22.805 s | Interior was predicted as fully opaque despite its partial transparency |
| Reflective wrench | 0.9714 | 15.208 s | All 766 pixels of the ring opening were selected as foreground |
| Printed box in perspective | 0.9998 | 16.831 s | Five background pixels were selected as foreground |
| Green PCB with drill holes | 0.9858 | 14.012 s | All four drill holes were filled, and 0.59% of foreground pixels were missed |

The transformed-image CLI check applied crop and rotation before inference and rendered the resulting digest-matched mask through the v2 recipe. Review the outline against the original and correct holes or retain the original background when the mask loses translucent detail. A high silhouette score alone does not certify a usable merchandise cutout. These are original synthetic scenes, with no claim about real-camera performance across product categories.

## Reproduce the benchmark

```sh
uv run --project tools/resaleflow-tools --locked --extra background-model python \
  tools/resaleflow-tools/segmentation-smoke.py \
  --assets "$model_dir" --output-directory /tmp/resaleflow-mask-benchmark
```

The script creates original synthetic scenes, ground-truth binary masks, and produced soft masks in a fresh directory. Its intersection-over-union metric thresholds the soft mask at 128 and compares against the scene silhouette. This measures outline detection. It does not establish fine matte accuracy, especially for glass and translucent packaging.
