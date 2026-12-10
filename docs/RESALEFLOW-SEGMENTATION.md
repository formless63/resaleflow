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
| SAM 2.1 Hiera Tiny | Meta and the ONNX exporter identify Apache-2.0. The optional CPU command accepts point and box prompts and returns a renderer-compatible mask. [Meta SAM 2](https://github.com/facebookresearch/sam2#license) · [ONNX export](https://huggingface.co/onnx-community/sam2.1-hiera-tiny-ONNX) |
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

[Synthetic segmentation comparison contact sheet](screenshots/segmentation-synthetic-comparison.png)

## SAM 2.1 Hiera Tiny comparison

Meta expressly licenses SAM 2 model checkpoints under Apache-2.0. The native `sam2.1_hiera_tiny.pt` downloaded from Meta's CDN matched the SHA-256 in Meta's official Hugging Face model repository at revision `de431c4043854a71d8101e17995dfe596bf101a5`. It was 156,008,466 bytes with digest `7402e0d864fa82708a20fbd15bc84245c2f26dff0eb43a4b5b93452deb34be69`. The experiment ran the ONNX conversion only. [Meta checkpoint terms](https://github.com/facebookresearch/sam2#license) · [Official checkpoint pointer](https://huggingface.co/facebook/sam2.1-hiera-tiny/blob/de431c4043854a71d8101e17995dfe596bf101a5/sam2.1_hiera_tiny.pt)

The four FP32 files matched the ONNX publisher's file pointers at upload revision `814a066640debee5a91e70aa401fb8e17e030503`. The same four file digests appear at publisher revision `b9034919d2d898944252ac8984061e0efa48ed21`, whose metadata states Apache-2.0 and identifies `facebook/sam2.1-hiera-tiny` as the base model. The inference4j mirror independently publishes the same four digests and names the same conversion lineage. The proof used the publisher's files, including both external-data sidecars. [Immutable export directory](https://huggingface.co/onnx-community/sam2.1-hiera-tiny-ONNX/tree/814a066640debee5a91e70aa401fb8e17e030503/onnx) · [Publisher model card](https://huggingface.co/onnx-community/sam2.1-hiera-tiny-ONNX) · [Mirror lineage](https://huggingface.co/inference4j/sam2.1-hiera-tiny)

| FP32 file | Bytes | SHA-256 |
| --- | ---: | --- |
| `vision_encoder.onnx` | 354,238 | `4f30aacd3aaefbca81a0b7fe4c1fc96345570ea0a6f80ced599493d1b3be2e8c` |
| `vision_encoder.onnx_data` | 134,084,864 | `e83df9866a5afe68ea7f0f721f18f65137fc3acbf0da1c74e946d363e09c69cc` |
| `prompt_encoder_mask_decoder.onnx` | 213,114 | `874414704c5d686db7d206a35f6e15d26563d50c8c4468fccc6739bd7e491dcf` |
| `prompt_encoder_mask_decoder.onnx_data` | 20,958,208 | `e9874d900dd4134ed60eab1e97910327c2419e0b2954485d8fd6e7f1a1470f47` |

The experiment reused the six 480 × 360 synthetic sources and their silhouette ground truth. The same CPU, Python and ONNX Runtime versions ran both graphs on two threads with the CPU memory arena disabled and a 4 GiB address-space cap. It used the publisher's 1024 × 1024 bilinear input and channel normalization. Prompts were chosen from each visible source and scaled to the graph coordinates. Selection used the decoder's highest predicted IoU among its three candidates. The mask was resized to source dimensions before thresholding logits at zero.

| Scene | One foreground point IoU | Box-only IoU | Box-only cold path |
| --- | ---: | ---: | ---: |
| Meter with attached cord | 0.1507 | 0.9937 | 3.498 s |
| Low-contrast lamp | 0.7910 | 0.9609 | 3.341 s |
| Translucent bottle | 0.9968 | 0.9420 | 3.140 s |
| Reflective wrench | 0.9842 | 0.9889 | 3.964 s |
| Printed box in perspective | 0.9973 | 0.9992 | 2.951 s |
| Green PCB with drill holes | 0.0007 | 0.9916 | 2.749 s |

The process peaked at 1,037,971,456 bytes of RSS (0.97 GiB). The cold path includes verification of all four digests, fresh sessions, image preprocessing, encoding and one decode. Repeated prompts against already-encoded source features took 56–100 ms per decode. A foreground point often selected only a subcomponent. The meter point result had predicted IoU 0.9711 and measured whole-item IoU 0.1507.

The wrench box reduced filled opening pixels to 84 of 766. Adding a foreground point `(240,176)` and a background point `(397,145)` to the box `(60,95)-(436,253)` cleared the opening, with whole-mask IoU 0.9852. The PCB box alone filled all four 97-pixel holes. Adding a foreground point `(240,214)` and background points at each drill center to box `(70,98)-(427,261)` cleared all four holes and omitted 5,200 true foreground pixels, reaching IoU 0.8880. The bottle interior remained fully selected with both prompt types. Binary silhouette extraction provides no recovered transparency.

Use a box as the starting prompt for operator-assisted masks, then review the whole item after a correction, especially with repeated fine features. SAM remains an optional offline CLI action. It shares the same pinned ONNX Runtime 1.32.0, NumPy 2.5.5, Pillow 13.0.0 and CPython 3.12 tool environment as the BiRefNet CPU workflow.

### Run prompted masks

The four files are available from the exact public revision without authentication. Keep them in a private directory. The tool verifies the byte size and SHA-256 of each file while copying it into a private temporary runtime directory. It runs the graphs and their verified sidecars from that directory under a 4 GiB Linux address-space cap. The CLI removes the temporary runtime copy after each run.

```sh
sam_dir="$PWD/.resaleflow/sam2"
sam_revision=814a066640debee5a91e70aa401fb8e17e030503
sam_origin=https://huggingface.co/onnx-community/sam2.1-hiera-tiny-ONNX
mkdir -p "$sam_dir"
for file in vision_encoder.onnx vision_encoder.onnx_data \
  prompt_encoder_mask_decoder.onnx prompt_encoder_mask_decoder.onnx_data
do
  curl --fail --location --proto '=https' --proto-redir '=https' \
    --max-time 180 --max-filesize 160000000 --output "$sam_dir/$file" \
    "$sam_origin/resolve/$sam_revision/onnx/$file" || exit 1
done
uv sync --locked --project tools/resaleflow-tools --extra background-model
scripts/resaleflow-tools describe image.sam2-mask
scripts/resaleflow-tools image sam2-mask original.jpg --assets "$sam_dir" \
  --prompts prompts.json --output mask-candidate.png
```

Use `schemaVersion: 1` and the original asset SHA-256 as `sourceSha256` in the prompts file. Include a normalized `box` in left, top, right, bottom order, up to 16 normalized `points` with `x`, `y` and a `foreground` or `background` label, or both. Without a box, supply at least one foreground point. Coordinates refer to the EXIF-oriented image after any `--recipe` geometry and before framing. A source-digest mismatch stops the operation before loading the inference graphs. The receipt records hashes for the source, prompts, optional geometry recipe, all four model files and the output mask.

The model emits a binary grayscale PNG. Pass its `mask_sha256` as `maskSha256` in the v2 edit recipe, retain the same geometry, and render via `image edit --mask mask-candidate.png` to a new derivative. The mask remains a candidate until visual review.

## Reproduce the benchmark

```sh
uv run --project tools/resaleflow-tools --locked --extra background-model python \
  tools/resaleflow-tools/segmentation-smoke.py \
  --assets "$model_dir" --output-directory /tmp/resaleflow-mask-benchmark
```

The script creates original synthetic scenes, ground-truth binary masks, and produced soft masks in a fresh directory. Its intersection-over-union metric thresholds the soft mask at 128 and compares against the scene silhouette. This measures outline detection. It does not establish fine matte accuracy, especially for glass and translucent packaging.

## Intel GPU experiment

The exact pinned SAM 2.1 Hiera Tiny encoder and decoder ran on Intel Iris Xe Graphics through OpenVINO 2026.5.0. The probe used an Ubuntu 24.04 runtime container pinned at `sha256:2c30e8daebc5bec3dd605d028c018ce97c1bdaeb1a9a908c550d7fd7eb859f49`. It mounted the render node only, ran without network, and compiled both graphs for `GPU` with FP32 precision. The decoder reported `GPU.0` and used fixed shapes for this prompt's single box and point. [OpenVINO Intel GPU configuration](https://docs.openvino.ai/2026/get-started/install-openvino/configurations/configurations-intel-gpu.html)

On the synthetic meter, the selected 256 × 256 masks agreed pixel-for-pixel at the zero-logit threshold using the same normalized image and prompts. The single cold GPU run spent 21.2 s compiling and 21.6 s executing. The CPU run with ONNX Runtime 1.32.0 and two threads spent 0.21 s initializing and 2.62 s executing. These are single runs on this host. A separate BiRefNet-lite GPU attempt exited 137 under a 9 GiB container cap before producing an output.

The CLI and worker continue to use their CPU configuration. GPU deployment and throughput across more than one fixture remain open.

```sh
uv run --project tools/resaleflow-tools --locked --extra background-model python \
  tools/resaleflow-tools/sam2-smoke.py \
  --assets "$sam_dir" --output-directory /tmp/resaleflow-sam2-smoke
```

The SAM smoke exercises CLI schema discovery, missing weights, stale geometry provenance, the combined wrench prompt, 90° geometry alignment, and rendering with the digest-matched mask. It uses the same synthetic wrench and verifies that the ring opening remains clear.
