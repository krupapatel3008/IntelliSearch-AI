from __future__ import annotations

import logging
import os
import shutil
import subprocess
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from app.core.config import get_settings

logger = logging.getLogger(__name__)

FALLBACK_TESSERACT_PATHS = (
    "/opt/homebrew/bin/tesseract",
    "/usr/local/bin/tesseract",
    "/usr/bin/tesseract",
)
MAX_ERROR_DETAIL_CHARS = 240


class OCRError(Exception):
    """Base error for OCR failures."""


class OCRUnavailableError(OCRError):
    """Tesseract is not installed or cannot be executed."""


class OCRExecutionError(OCRError):
    """Tesseract ran but could not produce text for an input."""


@dataclass(frozen=True)
class OcrResult:
    text: str
    confidence: float | None = None


INSTALL_HINT = (
    "Install Tesseract OCR (for example: `brew install tesseract` on macOS "
    "or `sudo apt install tesseract-ocr` on Ubuntu) and try again."
)


def _summarize_stderr(stderr: str | None) -> str:
    if not stderr:
        return ""
    lines = [line.strip() for line in stderr.splitlines() if line.strip()]
    if not lines:
        return ""
    detail = lines[-1]
    if len(detail) > MAX_ERROR_DETAIL_CHARS:
        detail = detail[: MAX_ERROR_DETAIL_CHARS - 1].rstrip() + "…"
    return detail


def resolve_tesseract_command(configured: str | None = None) -> str:
    """Return an executable path for Tesseract or raise OCRUnavailableError."""
    requested = (configured or get_settings().tesseract_cmd or "tesseract").strip()
    if not requested:
        requested = "tesseract"

    if os.sep in requested or requested.startswith("."):
        if Path(requested).is_file() and os.access(requested, os.X_OK):
            return requested
        raise OCRUnavailableError(
            "Tesseract OCR was not found at the configured path "
            f'"{requested}". {INSTALL_HINT}'
        )

    found = shutil.which(requested)
    if found:
        return found

    if requested == "tesseract":
        for candidate in FALLBACK_TESSERACT_PATHS:
            if Path(candidate).is_file() and os.access(candidate, os.X_OK):
                return candidate

    raise OCRUnavailableError(
        "Tesseract OCR is not installed or not available on PATH. " + INSTALL_HINT
    )


def is_ocr_available(configured: str | None = None) -> bool:
    try:
        resolve_tesseract_command(configured)
    except OCRUnavailableError:
        return False
    return True


def _execute_tesseract(args: list[str], *, timeout: float) -> str:
    try:
        completed = subprocess.run(
            args,
            capture_output=True,
            text=True,
            timeout=timeout,
            check=False,
        )
    except subprocess.TimeoutExpired as exc:
        raise OCRExecutionError(
            f"Tesseract timed out after {timeout:g} seconds while reading the image."
        ) from exc
    except FileNotFoundError as exc:
        raise OCRUnavailableError(
            "Tesseract OCR is not installed or not available on PATH. " + INSTALL_HINT
        ) from exc
    except OSError as exc:
        raise OCRExecutionError(f"Could not run Tesseract: {exc}") from exc

    if completed.returncode != 0:
        detail = _summarize_stderr(completed.stderr)
        if detail:
            raise OCRExecutionError(f"Tesseract could not read the image ({detail}).")
        raise OCRExecutionError(
            f"Tesseract could not read the image (exit code {completed.returncode})."
        )
    return completed.stdout or ""


def run_tesseract(
    image_path: Path,
    *,
    language: str = "eng",
    timeout: float = 60.0,
    tesseract_cmd: str | None = None,
    page_segmentation_mode: int = 6,
) -> str:
    """Run Tesseract on an image file and return the recognized text."""
    command = resolve_tesseract_command(tesseract_cmd)
    args = [
        command,
        str(image_path),
        "stdout",
        "-l",
        language,
        "--psm",
        str(page_segmentation_mode),
    ]
    return _execute_tesseract(args, timeout=timeout)


def _parse_tesseract_tsv(output: str) -> OcrResult:
    lines: list[str] = []
    confidence_values: list[float] = []
    current_line_key: tuple[str, ...] | None = None
    current_words: list[str] = []
    for position, row in enumerate(output.splitlines()):
        columns = row.split("\t")
        if position == 0 and columns and columns[0] == "level":
            continue
        if len(columns) < 12:
            continue
        if columns[0] != "5":
            continue
        word = "\t".join(columns[11:]).strip()
        if not word:
            continue
        line_key = (columns[1], columns[2], columns[3], columns[4])
        if current_line_key is not None and line_key != current_line_key:
            lines.append(" ".join(current_words))
            current_words = []
        current_line_key = line_key
        current_words.append(word)
        try:
            confidence = float(columns[10])
        except ValueError:
            confidence = -1.0
        if confidence >= 0:
            confidence_values.append(confidence)
    if current_words:
        lines.append(" ".join(current_words))
    text = "\n".join(lines)
    mean_confidence = (
        round(sum(confidence_values) / len(confidence_values), 1)
        if confidence_values
        else None
    )
    return OcrResult(text=text, confidence=mean_confidence)


def run_tesseract_with_confidence(
    image_path: Path,
    *,
    language: str = "eng",
    timeout: float = 60.0,
    tesseract_cmd: str | None = None,
    page_segmentation_mode: int = 6,
) -> OcrResult:
    """Run Tesseract with TSV output to get text plus mean word confidence."""
    command = resolve_tesseract_command(tesseract_cmd)
    args = [
        command,
        str(image_path),
        "stdout",
        "-l",
        language,
        "--psm",
        str(page_segmentation_mode),
        "tsv",
    ]
    output = _execute_tesseract(args, timeout=timeout)
    return _parse_tesseract_tsv(output)


def _ocr_image_file_with_confidence(
    image_path: Path,
    *,
    language: str = "eng",
    timeout: float = 60.0,
    tesseract_cmd: str | None = None,
) -> OcrResult:
    result = run_tesseract_with_confidence(
        image_path,
        language=language,
        timeout=timeout,
        tesseract_cmd=tesseract_cmd,
    )
    if not result.text.strip():
        fallback_text = run_tesseract(
            image_path,
            language=language,
            timeout=timeout,
            tesseract_cmd=tesseract_cmd,
        )
        if fallback_text.strip():
            return OcrResult(text=fallback_text, confidence=result.confidence)
    return result


def ocr_pdf_page_with_confidence(
    page: Any,
    *,
    language: str = "eng",
    dpi: int = 200,
    timeout: float = 60.0,
    tesseract_cmd: str | None = None,
) -> OcrResult:
    """Render a PyMuPDF page to a temporary PNG and OCR it with Tesseract."""
    handle, temp_name = tempfile.mkstemp(
        suffix=".png", prefix="intellisearch-ocr-"
    )
    os.close(handle)
    temp_path = Path(temp_name)
    try:
        try:
            pixmap = page.get_pixmap(dpi=dpi, alpha=False)
            pixmap.save(str(temp_path))
        except Exception as exc:
            raise OCRExecutionError(
                f"Could not render the PDF page for OCR: {exc}"
            ) from exc
        return _ocr_image_file_with_confidence(
            temp_path,
            language=language,
            timeout=timeout,
            tesseract_cmd=tesseract_cmd,
        )
    finally:
        try:
            temp_path.unlink(missing_ok=True)
        except OSError:
            logger.warning("Could not remove temporary OCR image %s", temp_path)


def ocr_pdf_page(
    page: Any,
    *,
    language: str = "eng",
    dpi: int = 200,
    timeout: float = 60.0,
    tesseract_cmd: str | None = None,
) -> str:
    """Render a PyMuPDF page to a temporary PNG and OCR it with Tesseract."""
    return ocr_pdf_page_with_confidence(
        page,
        language=language,
        dpi=dpi,
        timeout=timeout,
        tesseract_cmd=tesseract_cmd,
    ).text


def ocr_image_file_with_confidence(
    file_path: Path,
    *,
    language: str = "eng",
    timeout: float = 60.0,
    tesseract_cmd: str | None = None,
) -> OcrResult:
    """OCR a standalone image file and return text plus mean confidence."""
    return _ocr_image_file_with_confidence(
        file_path,
        language=language,
        timeout=timeout,
        tesseract_cmd=tesseract_cmd,
    )


def ocr_image_file(
    file_path: Path,
    *,
    language: str = "eng",
    timeout: float = 60.0,
    tesseract_cmd: str | None = None,
) -> str:
    """OCR a standalone PNG/JPG/WEBP image file with Tesseract."""
    return ocr_image_file_with_confidence(
        file_path,
        language=language,
        timeout=timeout,
        tesseract_cmd=tesseract_cmd,
    ).text


def ocr_image_bytes(
    image_bytes: bytes,
    *,
    suffix: str = ".png",
    language: str = "eng",
    timeout: float = 60.0,
    tesseract_cmd: str | None = None,
) -> OcrResult:
    """OCR raw image bytes by writing them to a temporary file first."""
    handle, temp_name = tempfile.mkstemp(
        suffix=suffix, prefix="intellisearch-ocr-bytes-"
    )
    os.close(handle)
    temp_path = Path(temp_name)
    try:
        temp_path.write_bytes(image_bytes)
        return _ocr_image_file_with_confidence(
            temp_path,
            language=language,
            timeout=timeout,
            tesseract_cmd=tesseract_cmd,
        )
    finally:
        try:
            temp_path.unlink(missing_ok=True)
        except OSError:
            logger.warning("Could not remove temporary OCR image %s", temp_path)
