# First day with ResaleFlow

This walkthrough takes one synthetic photo through intake, editing and export. It uses invented product and price data and does not contact eBay or Loxep.

[Download the bench meter photo](examples/bench-meter.png){ download }. The [optional phone HEIC](examples/bench-meter-phone.heic) lets you try the phone decoder. Use a disposable organization for practice.

## 1. Sign in and create a workspace {#step-1}

1. Open the [LAN workbench](http://192.168.1.227:3130), enter a unique test address such as `meter-practice@example.test`, and click **Email a sign-in link**.
2. On the LAN fixture, open the [test inbox](http://192.168.1.227:3135). Find the message for your test address and follow the sign-in link in the same browser. Hosted installations deliver the link to your configured email inbox.
3. Click **Manage organizations**. Enter **Name** `Meter practice` and a unique **Slug** such as `meter-practice-your-initials`. Click **Create**. If you use an existing organization, confirm its name in the **Organization** selector.

## 2. Create an intake batch {#step-2}

1. Open **Inbox**, click **New batch**, and enter `Training delivery` for **Batch name (optional)**.
2. Under **Instructions or notes**, enter `Synthetic exercise. Keep the label visible and prepare one square photo.`
3. Enter `Photo drop` in **Group for newly added files (optional)**. Click **Choose files**, select `bench-meter.png`, then click **Save intake batch**. Dragging a file onto the form works too.
4. Under **Batch files**, select the checkbox beside `bench-meter.png`. Enter `Bench meter` in **Move selected files to group** and click **Apply group to 1 file**. Confirm the card shows the new group and the original upload label.

<figure class="manual-shot" markdown="1">
![Inbox with selected organization, batches and file cards](images/workbench-inbox.png)
<figcaption>A batch connects the original files and instructions. File details exposes the asset ID used later in the proposal.</figcaption>
</figure>

## 3. Make a listing image {#step-3}

1. On the photo card, click **Image studio**. Open **Mask and presentation** and choose **Compact square · 640 × 640** in **Canvas**. Use the original background for this exercise, or select a plain background from the presentation controls.
2. Click **Render preview**. Compare the original and preview with **Side by side**. Make sure the item outline, meter markings and condition remain visible.
3. Click **Save derivative** and close the studio. Find the new PNG under **Batch files**. Open **File details** on that PNG and copy the asset UUID. Keep the original card available for the item record.

If Image studio cannot render on your installation, use the original photo for the remainder of the tutorial. Copy its asset UUID from **File details**. The LAN fixture has the optional renderer enabled.

## 4. Create a working item {#step-4}

1. Select the original photo in **Batch files**, then click **Create item from selected files**.
2. Set **Product name** to `ZX-42 bench meter`, **Working SKU** to `PRACTICE-METER`, **Product identifier** to `ZX-42` and **Quantity** to `1`.
3. Set **Receipt status** to **Received** for this simulated exercise. In **Observations**, enter `Synthetic practice photo of one meter. Label visible. Electrical operation untested.`
4. Click **Create working item** and then **Open created item**. Check the source image and item data under **Working items**.

For real work, record **Received** or **Verified** only from physical receipt or inspection. See [Intake and documents](intake.md) for an optional mixed PDF and invoice review exercise.

## 5. Prepare and approve a package {#step-5}

1. Open **Proposals**, click **New proposal**, and choose the meter in **Working item**. The item name and quantity prefill the listing.
2. Use these exercise values. Prices and condition are synthetic.

   | Field | Value |
   | --- | --- |
   | **Listing title** | `ZX-42 bench meter` |
   | **Description** | `Synthetic practice listing. Meter pictured. Electrical operation untested.` |
   | **eBay category** | `Test equipment` |
   | **Condition** | `Used` |
   | **Condition evidence** | `Training exercise. Visible housing and label reviewed in the source photo.` |
   | **Quantity** and **Sale mode** | `1` and **Unit** |
   | **Listing price** and **Currency** | `34.00` and `USD` |

3. Under **Listing images in order**, click **Add image**. Paste the UUID in **Asset ID**. Set **Image type** to **Actual product** and **Usage rights** to **Operator-owned** for this first-party fixture. Click **Create proposal**.
4. Read the **Readiness** section. If it shows a blocker, click **Edit proposal**, correct the fields, save and review the newly created revision. Once the proposal is ready, click **Approve revision 1** or the revision number shown.
5. Click **Listing ZIP** to download the listing and exact asset bytes. **JSON manifest** gives you the standalone package metadata. Keep practice packages private and local.

<figure class="manual-shot" markdown="1">
![Proposal detail, revision, images and export controls](images/workbench-proposal.png)
<figcaption>Review the displayed revision and its ordered images before exporting. An approved record exposes Listing ZIP and JSON manifest.</figcaption>
</figure>

Next, practice the [agent handoff](agent.md) or work through [an invoice review](intake.md#practice-with-a-synthetic-invoice).
