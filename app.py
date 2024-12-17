# app.py
import time
from datetime import datetime

from flask import Flask, jsonify, request, send_file, render_template
from pathlib import Path
from flask_cors import CORS
import sqlite3
import os
import base64
import json
import imghdr  # 用于检测文件是否为图片
from urllib.parse import quote
from werkzeug.utils import secure_filename
from PIL import Image
import requests
import logging
from logging.handlers import RotatingFileHandler

app = Flask(__name__, static_folder='templates/static', static_url_path='/static')
app.config['JSON_AS_ASCII'] = False
CORS(app)

DATABASE = '/data/files-root/feature-images.db'
RAW_IMAGE_DIR = '/new-disk-100g/raw_images'

# 内网前缀
IMG_URL_PREFIX = "http://192.168.10.153:40002/raw_images/"
# 外网前缀
IMG_PUBLIC_URL_PREFIX = "https://test-admin.chishine3d.com/raw_images/"

# 允许的图片类型
ALLOWED_EXTENSIONS = {'png', 'jpg', 'jpeg', 'gif', 'bmp'}


# 配置日志记录
def setup_logger():
    # 创建日志目录
    log_dir = 'logs'
    os.makedirs(log_dir, exist_ok=True)

    # 创建日志记录器
    logger = logging.getLogger('app')
    logger.setLevel(logging.INFO)

    # 创建按日期轮转的文件处理器
    handler = RotatingFileHandler(
        os.path.join(log_dir, 'app.log'),
        maxBytes=10 * 1024 * 1024,  # 10MB
        backupCount=5
    )

    # 设置日志格式
    formatter = logging.Formatter(
        '[%(asctime)s] %(levelname)s in %(module)s: %(message)s'
    )
    handler.setFormatter(formatter)

    # 添加处理器到日志记录器
    logger.addHandler(handler)

    return logger


logger = setup_logger()


def allowed_file(filename):
    return '.' in filename and filename.rsplit('.', 1)[1].lower() in ALLOWED_EXTENSIONS


def get_db():
    db = sqlite3.connect(DATABASE)
    db.row_factory = sqlite3.Row
    return db


def is_image_file(file_path):
    """检查文件是否为图片"""
    return imghdr.what(file_path) is not None


def scan_images():
    """扫描raw_image目录下的所有图片并返回文件信息"""
    image_files = []
    raw_image_path = Path(RAW_IMAGE_DIR)

    if not raw_image_path.exists():
        os.makedirs(raw_image_path)
        return image_files

    # 遍历所有子目录
    for directory in raw_image_path.iterdir():
        if directory.is_dir():
            # 遍历目录下的所有文件
            for file_path in directory.glob('*'):
                if file_path.is_file() and is_image_file(file_path):
                    image_files.append({
                        'fileName': file_path.name,
                        'directory': directory.name,
                        'full_path': str(file_path)
                    })

    return image_files


def init_db():
    """初始化数据库并导入图片数据"""
    with get_db() as db:
        # 创建表
        db.execute('''
            CREATE TABLE IF NOT EXISTS images (
                fileName TEXT,
                directory TEXT,
                category INTEGER DEFAULT 0,
                material INTEGER DEFAULT 0,
                features INTEGER DEFAULT 0,
                featuresScore INTEGER DEFAULT 5,
                color INTEGER DEFAULT 0,
                deepCamExposure INTEGER DEFAULT 5,
                marker INTEGER DEFAULT 0,
                update_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (fileName, directory)
            )
        ''')
        db.commit()

        # 扫描图片
        image_files = scan_images()

        # 获取现有记录
        cursor = db.cursor()
        cursor.execute('SELECT fileName, directory FROM images')
        existing_files = {(row[0], row[1]) for row in cursor.fetchall()}

        # 获取文件系统中实际存在的文件
        current_files = {(img['fileName'], img['directory']) for img in image_files}

        # # 删除不存在的记录
        # for file_name, directory in existing_files - current_files:
        #     cursor.execute('DELETE FROM images WHERE fileName = ? AND directory = ?',
        #                    (file_name, directory))

        # 插入新图片记录
        current_time = datetime.now().strftime('%Y-%m-%d %H:%M:%S')
        for image in image_files:
            if (image['fileName'], image['directory']) not in existing_files:
                cursor.execute('''
                    INSERT INTO images (
                        fileName, 
                        directory,
                        category,
                        material,
                        features,
                        featuresScore,
                        color,
                        deepCamExposure,
                        marker,
                        update_time
                    ) VALUES (?, ?, null, null, null, null, null, null, null, ?)
                ''', (image['fileName'], image['directory'], current_time))

        db.commit()


with app.app_context():
    init_db()


def get_image_url(directory, filename, public=False):
    # 将目录和文件名转换为GBK编码并进行URL编码
    encoded_directory = quote(directory.encode('utf8'))
    encoded_filename = quote(filename.encode('utf8'))
    prefix = IMG_PUBLIC_URL_PREFIX if public else IMG_URL_PREFIX
    return os.path.join(IMG_URL_PREFIX, encoded_directory, encoded_filename)
    # return os.path.join(IMG_URL_PREFIX, directory, filename)
    # try:
    #     file_path = os.path.join(RAW_IMAGE_DIR, directory, filename)
    #     with open(file_path, 'rb') as image_file:
    #         return base64.b64encode(image_file.read()).decode('utf-8')
    # except Exception as e:
    #     return None


# 添加根路由来服务 HTML 页面
@app.route('/')
def index():
    return render_template('index.html')


@app.route('/api/directories', methods=['GET'])
def get_directories():
    directories = [d for d in os.listdir(RAW_IMAGE_DIR)
                   if os.path.isdir(os.path.join(RAW_IMAGE_DIR, d))]
    return jsonify(directories)


@app.route('/api/images', methods=['GET'])
def get_images():
    directory = request.args.get('directory', '')

    with get_db() as db:
        cursor = db.cursor()
        if directory:
            cursor.execute('SELECT * FROM images WHERE directory = ?', (directory,))
        else:
            cursor.execute('SELECT * FROM images')
        rows = cursor.fetchall()

        result = []
        for row in rows:
            image_data = dict(row)
            image_data['base64'] = get_image_url(row['directory'], row['fileName'])
            if image_data['base64']:
                result.append(image_data)
            # 格式化 update_time
            if image_data['update_time']:
                image_data['update_time'] = datetime.strptime(
                    image_data['update_time'], '%Y-%m-%d %H:%M:%S'
                ).strftime('%Y-%m-%d %H:%M:%S')

        return jsonify(result)


@app.route('/api/refresh', methods=['POST'])
def refresh_database():
    """手动刷新数据库"""
    init_db()
    return jsonify({'message': 'Database refreshed successfully'})


@app.route('/api/image/<filename>', methods=['GET'])
def get_image(filename):
    directory = request.args.get('directory', '')

    with get_db() as db:
        cursor = db.cursor()
        cursor.execute('SELECT * FROM images WHERE fileName = ? and directory = ?', (filename, directory,))
        row = cursor.fetchone()

        if row:
            image_data = dict(row)
            image_data['base64'] = get_image_url(directory, filename)
            # 格式化 update_time
            if image_data['update_time']:
                image_data['update_time'] = datetime.strptime(
                    image_data['update_time'], '%Y-%m-%d %H:%M:%S'
                ).strftime('%Y-%m-%d %H:%M:%S')
            return jsonify(image_data)

        return jsonify({'error': 'Image not found'}), 404


@app.route('/api/image/<filename>', methods=['PUT'])
def update_image(filename):
    data = request.get_json()
    directory = request.args.get('directory', '')

    with get_db() as db:
        cursor = db.cursor()
        cursor.execute('''
            UPDATE images 
            SET category=?, material=?, features=?, featuresScore=?,
                color=?, deepCamExposure=?, marker=?, update_time=CURRENT_TIMESTAMP
            WHERE fileName=? and directory=?
        ''', (
            data['category'], data['material'], data['features'],
            data['featuresScore'], data['color'], data['deepCamExposure'],
            data['marker'], filename, directory
        ))
        db.commit()

        return jsonify({'message': 'Updated successfully'})


@app.route('/api/image/<filename>', methods=['DELETE'])
def delete_image(filename):
    directory = request.args.get('directory', '')

    try:
        # Delete file
        file_path = os.path.join(RAW_IMAGE_DIR, directory, filename)
        if os.path.exists(file_path):
            os.remove(file_path)

        # Delete database record
        with get_db() as db:
            cursor = db.cursor()
            cursor.execute('DELETE FROM images WHERE fileName = ? and directory = ?', (filename, directory,))
            db.commit()

        return jsonify({'message': 'Deleted successfully'})
    except Exception as e:
        return jsonify({'error': str(e)}), 500


@app.route('/api/export', methods=['GET'])
def export_json():
    directory = request.args.get('directory', '')

    with get_db() as db:
        cursor = db.cursor()
        cursor.execute('SELECT * FROM images')
        rows = cursor.fetchall()

        result = []
        for row in rows:
            image_data = dict(row)
            result.append(image_data)

        return jsonify(result)


@app.route('/upload', methods=['POST'])
def upload_file():
    if 'file' not in request.files:
        return jsonify({'error': '没有文件'}), 400

    file = request.files['file']
    directory = request.form.get('directory', '')

    if file.filename == '':
        return jsonify({'error': '没有选择文件'}), 400

    if not allowed_file(file.filename):
        return jsonify({'error': '不支持的文件类型'}), 400

    # 生成文件名：毫秒时间戳.原始后缀
    timestamp = time.time()
    ext = file.filename.rsplit('.', 1)[1].lower()
    filename = f"{timestamp}.{ext}"

    # 确保目录存在
    save_path = os.path.join(RAW_IMAGE_DIR, directory)
    os.makedirs(save_path, exist_ok=True)

    # 保存文件
    file_path = os.path.join(save_path, filename)
    file.save(file_path)

    # 返回文件URL
    public_url = f"{IMG_URL_PREFIX}{directory}/{filename}"
    # 更新数据库
    init_db()
    return jsonify({'url': public_url, 'fileName': filename, 'directory': directory})


# 检测主体
@app.route('/detect-object', methods=['POST'])
def detect_object():
    data = request.json
    fileName = data.get('fileName')
    directory = data.get('directory')
    if not fileName:
        return jsonify({'error': '缺少图片'}), 400
    image_url = get_image_url(directory, fileName, True)

    # 调用检测API
    headers = {'X-chatbot': 'revoscan5', 'Content-Type': 'application/json'}
    response = requests.post(
        'http://192.168.10.153:10280/assistant-api/v1/scan-inference/object-detection',
        headers=headers,
        json={'imageUrl': image_url},
        timeout=600
    )

    logger.info(f"调用检测API, 结果：{response}")

    if response.status_code != 200:
        return jsonify({'error': '检测API调用失败'}), 500

    result = response.json()
    logger.info(f"调用检测API, 结果：{result}", )
    return jsonify({'success': True, 'left': result['left'], 'top': result['top'], 'width': result['width'],
                    'height': result['height']})


# 裁剪主体
@app.route('/crop-object', methods=['POST'])
def crop_object():
    data = request.json
    fileName = data.get('fileName')
    directory = data.get('directory')
    if not fileName:
        return jsonify({'error': '缺少图片'}), 400
    image_url = get_image_url(directory, fileName, True)

    # 调用检测API
    headers = {'X-chatbot': 'revoscan5', 'Content-Type': 'application/json'}
    response = requests.post(
        'http://192.168.10.153:10280/assistant-api/v1/scan-inference/object-detection',
        headers=headers,
        json={'imageUrl': image_url},
        timeout=600
    )

    logger.info(f"调用检测API, 结果：{response}", )

    if response.status_code != 200:
        return jsonify({'error': '检测API调用失败'}), 500

    result = response.json()
    logger.info(f"调用检测API, 结果：{result}", )

    # 裁剪图片
    try:
        # 从URL下载图片
        image_path = os.path.join(RAW_IMAGE_DIR, directory, fileName)
        logger.info(f"图片地址：{image_path}")

        img = Image.open(image_path)
        cropped = img.crop((
            result['left'],
            result['top'],
            result['left'] + result['width'],
            result['top'] + result['height']
        ))
        cropped.save(image_path)

        return jsonify({'success': True})
    except Exception as e:
        return jsonify({'error': str(e)}), 500


@app.route('/ai-recognize', methods=['POST'])
def ai_recognize():
    data = request.json
    image_url = data.get('imageUrl')
    # 把内网地址替换为外网地址
    image_url = image_url.replace(IMG_URL_PREFIX, IMG_PUBLIC_URL_PREFIX)
    if not image_url:
        return jsonify({'error': '缺少图片URL'}), 400

    # 调用识别API
    headers = {'X-chatbot': 'revoscan5_beta'}
    payload = {
        'imageUrl': image_url,
        'left': 0,
        'top': 0,
        'width': 9999,
        'height': 9999,
        'phyWidth': 100,
        'phyHeight': 100,
        'deviceType': 'WEB_TEST'
    }

    response = requests.post(
        'http://192.168.10.153:10280/assistant-api/v1/scan-inference/scan-parameters',
        headers=headers,
        json=payload
    )

    if response.status_code != 200:
        return jsonify({'error': '识别API调用失败'}), 500

    result = response.json()
    if result.get('errCode') != 0:
        return jsonify({'error': result.get('errMsg')}), 400

    logger.info(f"AI识别结果：{result}")

    return jsonify(result['rawAttributes'])


if __name__ == '__main__':
    app.run(debug=True, host="0.0.0.0", port=5000)
