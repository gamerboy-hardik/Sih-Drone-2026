# Storage Recovery and Restore

## Current risk

The previous 64 GB SD card produced both MMC I/O recovery failures and ext4 checksum/directory corruption after a fresh reflash. A successful boot or successful `e2fsck` does not establish media reliability. Replace it with known-good storage before flight use.

## Offline filesystem check (human-operated)

These commands are guidance, not an automated repository script.

1. Boot a Linux live environment or use another Linux computer. Do not boot from the affected SD card.
2. Inspect devices with `lsblk -o NAME,SIZE,MODEL,FSTYPE,MOUNTPOINTS`.
3. Human-verify the approximately 62.5 GB removable card by size, model, and partition layout. Never assume `/dev/sdb` or `/dev/mmcblk0`.
4. Confirm the selected ext4 root partition is not mounted read/write.
5. Run `sudo e2fsck -f -D /dev/<VERIFIED_ROOT_PARTITION>`.
6. Review every repair prompt. Use `-y` only as a deliberate human decision.
7. Run `sudo e2fsck -f /dev/<VERIFIED_ROOT_PARTITION>` again until it reports clean.
8. Retain backups and treat any new checksum, timeout, or I/O error as a replacement trigger.

Never run filesystem repair against a mounted root filesystem or the Windows system disk. This project contains no script that formats, repairs, or selects a physical disk.

## Clean restore policy

Restore only source, manifests, models, configuration templates, and required assets. Do not restore `venv/`, `node_modules/`, `__pycache__/`, `.env`, or flattened copies of packages such as `logging.py` and `datetime.py`. Recreate dependencies from manifests.

The current backup did include `node_modules` and `__pycache__`. They are preserved for now but ignored by Git and must not be treated as the reproducible dependency source.

## Raspberry Pi environment baseline

```bash
sudo apt install -y python3-opencv
python3 -m venv --system-site-packages ~/Disaster/venv
source ~/Disaster/venv/bin/activate
python -m pip install onnxruntime
```

Review package versions for the reflashed OS before installing. Do not install the full `ultralytics` package on the Pi without reviewing its dependency resolution.

