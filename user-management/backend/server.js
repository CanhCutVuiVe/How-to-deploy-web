require("dotenv").config({quiet: true});
const dns = require("dns");
dns.setServers(["8.8.8.8", "8.8.4.4"]);

const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");

const app = express();

// Middleware
app.use(cors());
app.use(express.json());

// Kết nối MongoDB
mongoose
  .connect(process.env.MONGO_URI)
  .then(() => console.log("Connected to MongoDB"))
  .catch((err) => console.error("MongoDB Error:", err));

// Schema & Model (không thay đổi)
const UserSchema = new mongoose.Schema({
  name: {
    type: String,
    required: [true, "Tên không được để trống"],
    minlength: [2, "Tên phải có ít nhất 2 ký tự"],
    trim: true,
  },
  age: {
    type: Number,
    required: [true, "Tuổi không được để trống"],
    min: [0, "Tuổi phải >= 0"],
    validate: {
        validator: Number.isInteger,
        message: "Tuổi phải là số nguyên",
    },
  },
  email: {
    type: String,
    required: [true, "Email không được để trống"],
    match: [/^\S+@\S+\.\S+$/, "Email không hợp lệ"],
    unique: true,
    trim: true,
    lowercase: true,
  },
  address: {
    type: String,
    trim: true,
    default: "",
  },
});

const User = mongoose.model("User", UserSchema);

function handleWriteError(res, err) {
  if (err.code === 11000) {
    return res.status(400).json({ error: "Email đã tồn tại" });
  }
  return res.status(400).json({ error: err.message });
}

/**
 * Chuyển chuỗi tìm kiếm thành regex khớp không dấu tiếng Việt.
 * Ví dụ: "thanh hoa" → khớp "Thanh Hóa", "Thành Hoa", "THANH HOÁ"...
 */
function buildVietnameseRegex(str) {
  // Bảng ánh xạ: ký tự gốc → tất cả biến thể có dấu
  const variantMap = {
    a: "aáàảãạăắằẳẵặâấầẩẫậ",
    e: "eéèẻẽẹêếềểễệ",
    i: "iíìỉĩị",
    o: "oóòỏõọôốồổỗộơớờởỡợ",
    u: "uúùủũụưứừửữự",
    y: "yýỳỷỹỵ",
    d: "dđ",
  };

  // Ánh xạ ngược: ký tự có dấu → ký tự gốc
  const accentToBase = {};
  for (const [base, variants] of Object.entries(variantMap)) {
    for (const ch of variants) {
      accentToBase[ch] = base;
    }
  }

  return str
    .toLowerCase()
    .split("")
    .map((ch) => {
      const base = accentToBase[ch] || ch; // chuẩn hóa về ký tự gốc
      const variants = variantMap[base];
      if (variants) {
        // Tạo character class khớp mọi biến thể có dấu, case-insensitive do $options:'i'
        return "[" + variants + variants.toUpperCase() + "]";
      }
      // Escape các ký tự đặc biệt của regex
      return ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    })
    .join("");
}

// GET /api/users — danh sách có phân trang + tìm kiếm
app.get("/api/users", async (req, res) => {
  try {
    // Lấy query params
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 5));
    const search = (req.query.search || "").trim();

    const filter = search
      ? {
          $or: [
            // name và address: dùng regex thông minh khớp cả có dấu và không dấu
            { name:    { $regex: buildVietnameseRegex(search), $options: "i" } },
            { address: { $regex: buildVietnameseRegex(search), $options: "i" } },
            // email: không có dấu, tìm bình thường
            { email:   { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } },
          ],
        }
      : {};

    const skip = (page - 1) * limit;

    const [users, total] = await Promise.all([
      User.find(filter).skip(skip).limit(limit),
      User.countDocuments(filter),
    ]);

    const totalPages = Math.ceil(total / limit);

    // Trả về response
    res.json({
      page,
      limit,
      total,
      totalPages,
      data: users,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/users — tạo người dùng mới
app.post("/api/users", async (req, res) => {
  try {
    const { name, age, email, address } = req.body;
    const newUser = await User.create({ name, age, email, address });
    res.status(201).json({
      message: "Tạo người dùng thành công",
      data: newUser,
    });
  } catch (err) {
    handleWriteError(res, err);
  }
});

app.put("/api/users/:id", async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: "ID người dùng không hợp lệ" });
    }

    const updateData = {};
    for (const field of ["name", "age", "email", "address"]) {
      if (req.body[field] !== undefined) {
        updateData[field] = req.body[field];
      }
    }

    const updatedUser = await User.findByIdAndUpdate(id, updateData, {
      new: true,
      runValidators: true,
    });

    if (!updatedUser) {
      return res.status(404).json({ error: "Không tìm thấy người dùng" });
    }

    res.json({
      message: "Cập nhật người dùng thành công",
      data: updatedUser,
    });
  } catch (err) {
    handleWriteError(res, err);
  }
});

// DELETE /api/users/:id — xóa người dùng
app.delete("/api/users/:id", async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: "ID người dùng không hợp lệ" });
    }

    const deletedUser = await User.findByIdAndDelete(id);
    if (!deletedUser) {
      return res.status(404).json({ error: "Không tìm thấy người dùng" });
    }

    res.json({ message: "Xóa người dùng thành công" });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  console.log("Server running on http://localhost:3001");
})