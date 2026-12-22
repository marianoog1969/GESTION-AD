//! Excel cifrado con contraseña (cifrado «Agile» de Office: AES-256 + SHA-512).
//!
//! Se usa para exportar tablas que contienen secretos (contraseñas LAPS, claves de
//! recuperación de BitLocker, contraseñas generadas en acciones masivas). Excel y
//! LibreOffice piden la contraseña al abrir el archivo.

use std::io::{Cursor, Write};

use aes::cipher::{block_padding::NoPadding, BlockEncryptMut, KeyIvInit};
use base64::Engine;
use hmac::{Hmac, Mac};
use sha2::{Digest, Sha512};

use crate::error::{AdError, Result};

type Aes256CbcEnc = cbc::Encryptor<aes::Aes256>;

const SPIN_COUNT: u32 = 100_000;
const SEGMENT: usize = 4096;
const BLK_VERIFIER_INPUT: [u8; 8] = [0xFE, 0xA7, 0xD2, 0x76, 0x3B, 0x4B, 0x9E, 0x79];
const BLK_VERIFIER_VALUE: [u8; 8] = [0xD7, 0xAA, 0x0F, 0x6D, 0x30, 0x61, 0x34, 0x4E];
const BLK_KEY_VALUE: [u8; 8] = [0x14, 0x6E, 0x0B, 0xE7, 0xAB, 0xAC, 0xD0, 0xD6];
const BLK_INTEGRITY_KEY: [u8; 8] = [0x5F, 0xB2, 0xAD, 0x01, 0x0C, 0xB9, 0xE1, 0xF6];
const BLK_INTEGRITY_VALUE: [u8; 8] = [0xA0, 0x67, 0x7F, 0x02, 0xB2, 0x2C, 0x84, 0x33];

pub fn random_bytes<const N: usize>() -> [u8; N] {
    let mut b = [0u8; N];
    getrandom::fill(&mut b).expect("generador aleatorio del sistema");
    b
}

fn sha512(parts: &[&[u8]]) -> [u8; 64] {
    let mut h = Sha512::new();
    for p in parts {
        h.update(p);
    }
    h.finalize().into()
}

fn pad_to_block(mut v: Vec<u8>) -> Vec<u8> {
    let n = v.len().div_ceil(16) * 16;
    v.resize(n, 0);
    v
}

fn aes_cbc(key: &[u8], iv: &[u8], data: &[u8]) -> Vec<u8> {
    let mut buf = pad_to_block(data.to_vec());
    let n = buf.len();
    Aes256CbcEnc::new_from_slices(key, &iv[..16])
        .expect("clave AES-256")
        .encrypt_padded_mut::<NoPadding>(&mut buf, n)
        .expect("bloques completos");
    buf
}

/// Cifra un documento OOXML (xlsx, docx…) y devuelve el contenedor OLE que Office abre con contraseña.
pub fn encrypt_ooxml(plain: &[u8], password: &str) -> Result<Vec<u8>> {
    if password.chars().count() < 8 {
        return Err(AdError::Export("la contraseña del archivo debe tener al menos 8 caracteres".into()));
    }
    let pwd: Vec<u8> = password.encode_utf16().flat_map(u16::to_le_bytes).collect();
    let key_salt: [u8; 16] = random_bytes();
    let pwd_salt: [u8; 16] = random_bytes();
    let secret: [u8; 32] = random_bytes();

    // Derivación de la clave a partir de la contraseña.
    let mut h = sha512(&[&pwd_salt, &pwd]);
    for i in 0..SPIN_COUNT {
        h = sha512(&[&i.to_le_bytes(), &h]);
    }
    let derive = |blk: &[u8]| sha512(&[&h, blk])[..32].to_vec();
    let verifier: [u8; 16] = random_bytes();
    let enc_verifier_input = aes_cbc(&derive(&BLK_VERIFIER_INPUT), &pwd_salt, &verifier);
    let enc_verifier_value = aes_cbc(&derive(&BLK_VERIFIER_VALUE), &pwd_salt, &sha512(&[&verifier]));
    let enc_key_value = aes_cbc(&derive(&BLK_KEY_VALUE), &pwd_salt, &secret);

    // Paquete cifrado por segmentos de 4096 bytes.
    let mut package = Vec::with_capacity(plain.len() + 64);
    package.extend_from_slice(&(plain.len() as u64).to_le_bytes());
    for (i, chunk) in plain.chunks(SEGMENT).enumerate() {
        let iv = sha512(&[&key_salt, &(i as u32).to_le_bytes()]);
        package.extend(aes_cbc(&secret, &iv, chunk));
    }

    // Integridad: HMAC-SHA512 del paquete cifrado.
    let hmac_key: [u8; 64] = random_bytes();
    let mut mac = <Hmac<Sha512> as Mac>::new_from_slice(&hmac_key).expect("clave HMAC");
    mac.update(&package);
    let hmac_value = mac.finalize().into_bytes();
    let enc_hmac_key = aes_cbc(&secret, &sha512(&[&key_salt, &BLK_INTEGRITY_KEY]), &hmac_key);
    let enc_hmac_value = aes_cbc(&secret, &sha512(&[&key_salt, &BLK_INTEGRITY_VALUE]), &hmac_value);

    let b64 = |b: &[u8]| base64::engine::general_purpose::STANDARD.encode(b);
    let xml = format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<encryption xmlns="http://schemas.microsoft.com/office/2006/encryption" xmlns:p="http://schemas.microsoft.com/office/2006/keyEncryptor/password" xmlns:c="http://schemas.microsoft.com/office/2006/keyEncryptor/certificate"><keyData saltSize="16" blockSize="16" keyBits="256" hashSize="64" cipherAlgorithm="AES" cipherChaining="ChainingModeCBC" hashAlgorithm="SHA512" saltValue="{ks}"/><dataIntegrity encryptedHmacKey="{hk}" encryptedHmacValue="{hv}"/><keyEncryptors><keyEncryptor uri="http://schemas.microsoft.com/office/2006/keyEncryptor/password"><p:encryptedKey spinCount="{SPIN_COUNT}" saltSize="16" blockSize="16" keyBits="256" hashSize="64" cipherAlgorithm="AES" cipherChaining="ChainingModeCBC" hashAlgorithm="SHA512" saltValue="{ps}" encryptedVerifierHashInput="{vi}" encryptedVerifierHashValue="{vv}" encryptedKeyValue="{kv}"/></keyEncryptor></keyEncryptors></encryption>"#,
        ks = b64(&key_salt),
        hk = b64(&enc_hmac_key),
        hv = b64(&enc_hmac_value),
        ps = b64(&pwd_salt),
        vi = b64(&enc_verifier_input),
        vv = b64(&enc_verifier_value),
        kv = b64(&enc_key_value),
    );
    let mut info = Vec::new();
    info.extend_from_slice(&4u16.to_le_bytes());
    info.extend_from_slice(&4u16.to_le_bytes());
    info.extend_from_slice(&0x40u32.to_le_bytes());
    info.extend_from_slice(xml.as_bytes());

    container(&info, &package).map_err(|e| AdError::Export(format!("contenedor cifrado: {e}")))
}

/// Contenedor OLE con los flujos que exige Office (DataSpaces + EncryptionInfo + EncryptedPackage).
fn container(info: &[u8], package: &[u8]) -> std::io::Result<Vec<u8>> {
    let mut comp = cfb::CompoundFile::create(Cursor::new(Vec::new()))?;
    let mut put = |path: &str, data: &[u8]| -> std::io::Result<()> {
        let mut s = comp.create_stream(path)?;
        s.write_all(data)
    };
    put("/EncryptionInfo", info)?;
    put("/EncryptedPackage", package)?;
    drop(put);
    comp.create_storage("/\u{6}DataSpaces")?;
    comp.create_storage("/\u{6}DataSpaces/DataSpaceInfo")?;
    comp.create_storage("/\u{6}DataSpaces/TransformInfo")?;
    comp.create_storage("/\u{6}DataSpaces/TransformInfo/StrongEncryptionTransform")?;
    let mut put = |path: &str, data: &[u8]| -> std::io::Result<()> {
        let mut s = comp.create_stream(path)?;
        s.write_all(data)
    };
    put("/\u{6}DataSpaces/Version", &version_stream())?;
    put("/\u{6}DataSpaces/DataSpaceMap", &data_space_map())?;
    put("/\u{6}DataSpaces/DataSpaceInfo/StrongEncryptionDataSpace", &data_space_definition())?;
    put("/\u{6}DataSpaces/TransformInfo/StrongEncryptionTransform/\u{6}Primary", &primary_transform())?;
    drop(put);
    comp.flush()?;
    Ok(comp.into_inner().into_inner())
}

/// Cadena «UNICODE-LP-P4»: longitud en bytes, UTF-16LE y relleno a 4 bytes.
fn lp_p4(s: &str) -> Vec<u8> {
    let b: Vec<u8> = s.encode_utf16().flat_map(u16::to_le_bytes).collect();
    let mut out = (b.len() as u32).to_le_bytes().to_vec();
    out.extend(&b);
    while out.len() % 4 != 0 {
        out.push(0);
    }
    out
}

fn u32s(v: &[u32]) -> Vec<u8> {
    v.iter().flat_map(|x| x.to_le_bytes()).collect()
}

fn version_stream() -> Vec<u8> {
    let mut v = lp_p4("Microsoft.Container.DataSpaces");
    // Versiones de lector, actualizador y escritor: 1.0 (pares u16 mayor/menor).
    for _ in 0..3 {
        v.extend(1u16.to_le_bytes());
        v.extend(0u16.to_le_bytes());
    }
    v
}

fn data_space_map() -> Vec<u8> {
    let mut entry = u32s(&[1, 0]); // 1 componente de referencia, tipo flujo
    entry.extend(lp_p4("EncryptedPackage"));
    entry.extend(lp_p4("StrongEncryptionDataSpace"));
    let mut v = u32s(&[8, 1]); // longitud de cabecera, nº de entradas
    v.extend(((entry.len() + 4) as u32).to_le_bytes());
    v.extend(entry);
    v
}

fn data_space_definition() -> Vec<u8> {
    let mut v = u32s(&[8, 1]);
    v.extend(lp_p4("StrongEncryptionTransform"));
    v
}

fn primary_transform() -> Vec<u8> {
    let mut t = u32s(&[1]); // tipo de transformación
    t.extend(lp_p4("{FF9A3F03-56EF-4613-BDD5-5A41C1D07246}"));
    let mut v = ((t.len() + 4) as u32).to_le_bytes().to_vec();
    v.extend(t);
    v.extend(lp_p4("Microsoft.Container.EncryptionTransform"));
    for _ in 0..3 {
        v.extend(1u16.to_le_bytes());
        v.extend(0u16.to_le_bytes());
    }
    v.extend(u32s(&[0, 0, 0, 4])); // EncryptionTransformInfo: nombre vacío, tamaño de bloque 0, sin cifrado extra, 4
    v
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hex(v: &[u8]) -> String {
        v.iter().map(|b| format!("{b:02x}")).collect()
    }

    // Los flujos fijos deben coincidir byte a byte con los que escribe Office.
    #[test]
    fn flujos_fijos() {
        assert_eq!(hex(&version_stream()), VERSION);
        assert_eq!(hex(&data_space_map()), MAP);
        assert_eq!(hex(&data_space_definition()), DEF);
        assert_eq!(hex(&primary_transform()), PRIMARY);
    }

    #[test]
    fn contrasena_corta() {
        assert!(encrypt_ooxml(b"x", "corta").is_err());
    }

    const VERSION: &str = "3c0000004d006900630072006f0073006f00660074002e0043006f006e007400610069006e00650072002e004400610074006100530070006100630065007300010000000100000001000000";
    const MAP: &str = "08000000010000006800000001000000000000002000000045006e0063007200790070007400650064005000610063006b00610067006500320000005300740072006f006e00670045006e006300720079007000740069006f006e004400610074006100530070006100630065000000";
    const DEF: &str = "0800000001000000320000005300740072006f006e00670045006e006300720079007000740069006f006e005400720061006e00730066006f0072006d000000";
    const PRIMARY: &str = "58000000010000004c0000007b00460046003900410033004600300033002d0035003600450046002d0034003600310033002d0042004400440035002d003500410034003100430031004400300037003200340036007d004e0000004d006900630072006f0073006f00660074002e0043006f006e007400610069006e00650072002e0045006e006300720079007000740069006f006e005400720061006e00730066006f0072006d00000001000000010000000100000000000000000000000000000004000000";
}
