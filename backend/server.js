//Servidor

//Librerias
const express = require('express');
const cors = require('cors');
const multer = require('multer');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
require('dotenv').config();

const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

const PORT = process.env.API_PORT || 4000;
const JWT_SECRET = process.env.JWT_SECRET || 'replace_this_secret';

const app = express();
app.use(cors());
app.use(express.json());

// === Cloudinary Config ===
const { CloudinaryStorage } = require("multer-storage-cloudinary");
const cloudinary = require("./cloudinary");

const storage = new CloudinaryStorage({
  cloudinary: cloudinary,
  params: {
    folder: "my-marketplace",
    allowed_formats: ["jpg", "png", "jpeg", "webp"],
    public_id: () => Date.now(),
  },
});

const upload = multer({ storage });

// === Auth Middleware ===
function authMiddleware(req, res, next) {
  const header = req.headers.authorization;
  if (!header) return res.status(401).json({ error: 'authorization required' });
  const parts = header.split(' ');
  if (parts.length !== 2) return res.status(401).json({ error: 'invalid auth header' });

  const token = parts[1];
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    req.user = payload;
    next();
  } catch (e) {
    return res.status(401).json({ error: 'invalid token' });
  }
}

// === Auth Endpoints ===
app.post('/api/auth/register', async (req, res) => {
  try {
    const { email, password, nombre, telefono } = req.body;
    if (!email || !password || !nombre) {
      return res.status(400).json({ error: 'nombre, email y password son obligatorios' });
    }

    const existing = await prisma.usuarios.findUnique({ where: { email } });
    if (existing) return res.status(409).json({ error: 'email ya está en uso' });

    const hash = await bcrypt.hash(password, 10);
    const user = await prisma.usuarios.create({
      data: { email, password: hash, nombre, telefono }
    });

    const token = jwt.sign({ userId: user.id, email: user.email }, JWT_SECRET, { expiresIn: '7d' });
    res.status(201).json({ user: { id: user.id, email: user.email, nombre: user.nombre }, token });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'internal error' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'email y password requeridos' });

    const user = await prisma.usuarios.findUnique({ where: { email } });
    if (!user) return res.status(401).json({ error: 'credenciales inválidas' });

    const match = await bcrypt.compare(password, user.password);
    if (!match) return res.status(401).json({ error: 'credenciales inválidas' });

    const token = jwt.sign({ userId: user.id, email: user.email }, JWT_SECRET, { expiresIn: '7d' });
    res.json({ user: { id: user.id, email: user.email, nombre: user.nombre }, token });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'internal error' });
  }
});

// === Upload endpoint ===
app.post("/api/upload", upload.array("files", 10), (req, res) => {
  try {
    const files = (req.files || []).map(f => ({ url: f.path }));
    res.json({ uploaded: files });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "error uploading" });
  }
});

// === Listings Endpoints (vehiculos + imagenes) ===
// Crear vehículo
app.post('/api/vehiculos', authMiddleware, upload.array('images', 5), async (req, res) => {
  try {
    const { marca, modelo, anio, precio, descripcion } = req.body;
    if (!marca || !modelo || !anio || !precio) {
      return res.status(400).json({ error: 'marca, modelo, anio y precio son obligatorios' });
    }

    const anioNum = Number(anio);
    const precioNum = Number(precio);
    const currentYear = new Date().getFullYear();

    if (isNaN(anioNum) || anioNum < 1900 || anioNum > currentYear) {
      return res.status(400).json({ error: 'anio no es válido' });
    }
    if (isNaN(precioNum) || precioNum <= 0) {
      return res.status(400).json({ error: 'precio no es válido' });
    }

    const imageUrls = (req.files || []).map(f => f.path);

    const vehiculo = await prisma.vehiculos.create({
      data: {
        marca,
        modelo,
        anio: anioNum,
        precio: precioNum,
        descripcion: descripcion || '',
        usuarios: { connect: { id: Number(req.user.userId) } },
        imagenes: imageUrls.length
          ? { create: imageUrls.map(url => ({ url })) }
          : undefined,
      },
      include: { imagenes: true, usuarios: true }
    });

    res.status(201).json(vehiculo);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'internal error' });
  }
});

// === Listar vehículos con filtros y paginación ===
app.get('/api/vehiculos', async (req, res) => {
  try {
    const { marca, modelo, anio, minPrecio, maxPrecio, page = 1, limit = 10 } = req.query;
    const filters = {};

    // Marca y modelo (búsqueda parcial, insensible a mayúsculas)
    if (marca) filters.marca = { contains: String(marca), mode: "insensitive" };
    if (modelo) filters.modelo = { contains: String(modelo), mode: "insensitive" };

    // Año
    if (anio) {
      const anioNum = Number(anio);
      if (isNaN(anioNum)) {
        return res.status(400).json({ error: "anio debe ser un número" });
      }
      filters.anio = anioNum;
    }

    // Precios
    if (minPrecio || maxPrecio) {
      const min = minPrecio ? Number(minPrecio) : undefined;
      const max = maxPrecio ? Number(maxPrecio) : undefined;

      if ((minPrecio && isNaN(min)) || (maxPrecio && isNaN(max))) {
        return res.status(400).json({ error: "minPrecio y maxPrecio deben ser números" });
      }

      filters.precio = {};
      if (min !== undefined) filters.precio.gte = min;
      if (max !== undefined) filters.precio.lte = max;
    }

    // Paginación
    const skip = (Number(page) - 1) * Number(limit);

    const [vehiculos, total] = await Promise.all([
      prisma.vehiculos.findMany({
        where: filters,
        include: { imagenes: true, usuarios: true },
        orderBy: { fecha_publicacion: 'desc' },
        skip,
        take: Number(limit)
      }),
      prisma.vehiculos.count({ where: filters })
    ]);

    res.json({
      data: vehiculos,
      pagination: {
        total,
        page: Number(page),
        limit: Number(limit),
        totalPages: Math.ceil(total / Number(limit))
      }
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'internal error' });
  }
});

// Buscar vehículos (marca, modelo, descripción)
app.get('/api/vehiculos/buscar', async (req, res) => {
  try {
    const { q } = req.query;
    if (!q) return res.status(400).json({ error: "query q es requerida" });

    const vehiculos = await prisma.vehiculos.findMany({
      where: {
        OR: [
          { marca: { contains: q, mode: "insensitive" } },
          { modelo: { contains: q, mode: "insensitive" } },
          { descripcion: { contains: q, mode: "insensitive" } }
        ]
      },
      include: { imagenes: true, usuarios: true },
      orderBy: { fecha_publicacion: "desc" }
    });

    res.json(vehiculos);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "internal error" });
  }
});

// Listar vehículos más recientes
app.get('/api/vehiculos/recientes', async (req, res) => {
  try {
    const { limit = 5 } = req.query;
    const vehiculos = await prisma.vehiculos.findMany({
      include: { imagenes: true, usuarios: true },
      orderBy: { fecha_publicacion: "desc" },
      take: Number(limit)
    });

    res.json(vehiculos);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "internal error" });
  }
});

// === Obtener vehículo por ID ===
app.get('/api/vehiculos/:id', async (req, res) => {
  try {
    const { id } = req.params;

    const vehiculo = await prisma.vehiculos.findUnique({
      where: { id: Number(id) },
      include: { imagenes: true, usuarios: true }
    });

    if (!vehiculo) {
      return res.status(404).json({ error: 'vehículo no encontrado' });
    }

    res.json(vehiculo);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'internal error' });
  }
});

// Actualizar vehículo
app.put('/api/vehiculos/:id', authMiddleware, async (req, res) => {
  try {
    const { id } = req.params;
    const { marca, modelo, anio, precio, descripcion } = req.body;

    const vehiculo = await prisma.vehiculos.findUnique({ where: { id: Number(id) } });
    if (!vehiculo) return res.status(404).json({ error: 'vehículo no encontrado' });

    if (vehiculo.usuario_id !== req.user.userId) {
      return res.status(403).json({ error: 'no tienes permiso para editar este vehículo' });
    }

    let anioNum = anio ? Number(anio) : vehiculo.anio;
    let precioNum = precio ? Number(precio) : vehiculo.precio;
    const currentYear = new Date().getFullYear();

    if (anio && (isNaN(anioNum) || anioNum < 1900 || anioNum > currentYear)) {
      return res.status(400).json({ error: 'anio no es válido' });
    }
    if (precio && (isNaN(precioNum) || precioNum <= 0)) {
      return res.status(400).json({ error: 'precio no es válido' });
    }

    const updated = await prisma.vehiculos.update({
      where: { id: Number(id) },
      data: {
        marca: marca || vehiculo.marca,
        modelo: modelo || vehiculo.modelo,
        anio: anioNum,
        precio: precioNum,
        descripcion: descripcion !== undefined ? descripcion : vehiculo.descripcion
      },
      include: { imagenes: true, usuarios: true }
    });

    res.json(updated);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'internal error' });
  }
});

// Eliminar vehículo
app.delete('/api/vehiculos/:id', authMiddleware, async (req, res) => {
  try {
    const { id } = req.params;

    const vehiculo = await prisma.vehiculos.findUnique({ where: { id: Number(id) } });
    if (!vehiculo) return res.status(404).json({ error: 'vehículo no encontrado' });

    if (vehiculo.usuario_id !== req.user.userId) {
      return res.status(403).json({ error: 'no tienes permiso para eliminar este vehículo' });
    }

    await prisma.imagenes.deleteMany({ where: { vehiculo_id: vehiculo.id } });
    await prisma.vehiculos.delete({ where: { id: vehiculo.id } });

    res.json({ message: 'vehículo eliminado correctamente' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'internal error' });
  }
});

// === Healthcheck ===
app.get('/api/health', (req, res) => {
  res.json({ ok: true, now: new Date().toISOString() });
});

// === Start server ===
app.listen(PORT, () => {
  console.log(`API listening on http://localhost:${PORT}`);
});
